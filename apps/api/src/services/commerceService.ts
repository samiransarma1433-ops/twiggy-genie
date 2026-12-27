import { prisma } from "../config/prisma.js";
import { checkDishSafety, computeCartHash, sanitizeCatalogText } from "../guardrails/safety.js";

const CITY_CENTERS: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

const ORDER_STAGES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;

export function calculateTravelMinutes(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const rKm = 6371;
  const dLat = toRad(toLat - fromLat);
  const dLng = toRad(toLng - fromLng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(fromLat)) * Math.cos(toRad(toLat)) * Math.sin(dLng / 2) ** 2;
  const distanceKm = 2 * rKm * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.max(5, Math.round(distanceKm * 3.5));
}

export async function searchRestaurants(
  userId: string,
  filters: {
    city?: string;
    cuisine?: string;
    vegOnly?: boolean;
    maxPrice?: number;
    minRating?: number;
    maxEtaMinutes?: number;
    query?: string;
  }
) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { profile: true },
  });
  if (!user || !user.profile) {
    throw new Error("User profile not found");
  }

  const city = filters.city ?? user.profile.city;
  const origin = CITY_CENTERS[city] ?? CITY_CENTERS.Bengaluru;

  const restaurants = await prisma.restaurant.findMany({
    where: {
      city,
      ...(filters.cuisine
        ? { cuisine: { equals: filters.cuisine, mode: "insensitive" } }
        : {}),
      ...(filters.minRating !== undefined
        ? { rating: { gte: filters.minRating } }
        : {}),
      ...(filters.query
        ? {
            OR: [
              { name: { contains: filters.query, mode: "insensitive" } },
              { cuisine: { contains: filters.query, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    include: {
      dishes: {
        where: {
          ...(filters.vegOnly ? { vegType: "veg" } : {}),
          ...(filters.maxPrice !== undefined ? { price: { lte: filters.maxPrice } } : {}),
        },
      },
    },
  });

  return restaurants
    .map((r) => {
      const avgPrep =
        r.dishes.length > 0
          ? Math.round(r.dishes.reduce((acc, d) => acc + d.prepMinutes, 0) / r.dishes.length)
          : 20;
      const travelMinutes = calculateTravelMinutes(origin.lat, origin.lng, r.lat, r.lng);
      const etaMinutes = avgPrep + travelMinutes;

      const safeDishes = r.dishes.filter(
        (d) => checkDishSafety(user.profile!, d).allowed
      );

      return {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: sanitizeCatalogText(r.description),
        rating: r.rating,
        isOpen: r.isOpen,
        priceBand: r.priceBand,
        etaMinutes,
        matchingSafeDishCount: safeDishes.length,
      };
    })
    .filter((r) =>
      filters.maxEtaMinutes !== undefined ? r.etaMinutes <= filters.maxEtaMinutes : true
    )
    .sort((a, b) => b.rating - a.rating || a.etaMinutes - b.etaMinutes);
}

export async function getMenuForUser(
  userId: string,
  restaurantId: string,
  options?: { maxPrice?: number; maxSpiceLevel?: number; query?: string }
) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { profile: true },
  });
  if (!user || !user.profile) {
    throw new Error("User profile not found");
  }

  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
    include: {
      dishes: {
        where: {
          ...(options?.maxPrice !== undefined ? { price: { lte: options.maxPrice } } : {}),
          ...(options?.maxSpiceLevel !== undefined
            ? { spiceLevel: { lte: options.maxSpiceLevel } }
            : {}),
          ...(options?.query
            ? { name: { contains: options.query, mode: "insensitive" } }
            : {}),
        },
      },
    },
  });

  if (!restaurant) {
    return null;
  }

  const origin = CITY_CENTERS[user.profile.city] ?? CITY_CENTERS.Bengaluru;
  const travelMinutes = calculateTravelMinutes(
    origin.lat,
    origin.lng,
    restaurant.lat,
    restaurant.lng
  );

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      description: sanitizeCatalogText(restaurant.description),
      rating: restaurant.rating,
      isOpen: restaurant.isOpen,
      travelMinutes,
    },
    dishes: restaurant.dishes
      .map((dish) => {
        const safety = checkDishSafety(user.profile!, dish);
        return {
          ...dish,
          etaMinutes: dish.prepMinutes + travelMinutes,
          safeForUser: safety.allowed,
          blockedReason: safety.allowed ? null : safety.reason,
        };
      })
      .filter((d) => d.safeForUser),
  };
}

export async function addDishToCart(
  userId: string,
  dishId: string,
  quantity: number,
  replaceCart = false
) {
  if (quantity <= 0) {
    throw new Error("Quantity must be greater than 0");
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { profile: true },
  });
  if (!user || !user.profile) {
    throw new Error("User profile not found");
  }

  const dish = await prisma.dish.findUnique({
    where: { id: dishId },
    include: { restaurant: true },
  });
  if (!dish) {
    throw new Error(`Dish ${dishId} not found`);
  }
  if (!dish.restaurant.isOpen) {
    throw new Error(`Restaurant ${dish.restaurant.name} is currently closed`);
  }

  const safety = checkDishSafety(user.profile, dish);
  if (!safety.allowed) {
    throw new Error(`Blocked by safety guardrail (${safety.code}): ${safety.reason}`);
  }

  const existingCart = await prisma.cart.findUnique({
    where: { userId },
    include: { items: true },
  });

  if (
    existingCart &&
    existingCart.restaurantId &&
    existingCart.restaurantId !== dish.restaurantId &&
    existingCart.items.length > 0
  ) {
    if (!replaceCart) {
      throw new Error(
        `Cart already has items from ${existingCart.restaurantId}. Pass replaceCart=true to switch restaurants.`
      );
    }
    await prisma.cartItem.deleteMany({ where: { cartId: existingCart.id } });
  }

  const cart = await prisma.cart.upsert({
    where: { userId },
    update: { restaurantId: dish.restaurantId },
    create: { userId, restaurantId: dish.restaurantId },
  });

  await prisma.cartItem.upsert({
    where: { cartId_dishId: { cartId: cart.id, dishId } },
    update: { quantity: { increment: quantity } },
    create: { cartId: cart.id, dishId, quantity },
  });

  return getCartSummary(userId);
}

export async function getCartSummary(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { profile: true },
  });
  const cart = await prisma.cart.findUnique({
    where: { userId },
    include: {
      restaurant: true,
      items: { include: { dish: true } },
    },
  });

  if (!cart || !cart.restaurant) {
    return { restaurant: null, items: [], subtotal: 0, etaMinutes: 0, cartHash: computeCartHash(null, []) };
  }

  const origin = CITY_CENTERS[user?.profile?.city ?? "Bengaluru"] ?? CITY_CENTERS.Bengaluru;
  const travelMinutes = calculateTravelMinutes(
    origin.lat,
    origin.lng,
    cart.restaurant.lat,
    cart.restaurant.lng
  );

  let subtotal = 0;
  let maxPrep = 0;
  const items = cart.items.map((item) => {
    const lineTotal = item.dish.price * item.quantity;
    subtotal += lineTotal;
    maxPrep = Math.max(maxPrep, item.dish.prepMinutes);
    return {
      dishId: item.dishId,
      name: item.dish.name,
      quantity: item.quantity,
      unitPrice: item.dish.price,
      lineTotal,
    };
  });

  const cartHash = computeCartHash(
    cart.restaurantId,
    items.map((i) => ({ dishId: i.dishId, quantity: i.quantity }))
  );

  return {
    restaurant: {
      id: cart.restaurant.id,
      name: cart.restaurant.name,
      isOpen: cart.restaurant.isOpen,
    },
    items,
    subtotal,
    etaMinutes: items.length > 0 ? maxPrep + travelMinutes : 0,
    cartHash,
  };
}

export async function previewOrderForUser(userId: string) {
  const cart = await getCartSummary(userId);
  if (!cart.restaurant || cart.items.length === 0) {
    throw new Error("Cannot preview an empty cart");
  }
  if (!cart.restaurant.isOpen) {
    throw new Error(`Restaurant ${cart.restaurant.name} is closed`);
  }

  const deliveryFee = cart.subtotal >= 499 ? 0 : 40;
  const totalAmount = cart.subtotal + deliveryFee;
  const requiresHighValueAck = totalAmount > 2000;
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

  const confirmation = await prisma.orderConfirmation.create({
    data: {
      userId,
      cartHash: cart.cartHash,
      totalAmount,
      etaMinutes: cart.etaMinutes,
      requiresHighValueAck,
      expiresAt,
    },
  });

  return {
    confirmationId: confirmation.id,
    restaurant: cart.restaurant,
    items: cart.items,
    subtotal: cart.subtotal,
    deliveryFee,
    totalAmount,
    etaMinutes: cart.etaMinutes,
    requiresHighValueAck,
    expiresAt: confirmation.expiresAt.toISOString(),
  };
}

export async function placeOrderForUser(
  userId: string,
  confirmationId: string,
  confirmHighValue = false
) {
  return prisma.$transaction(async (tx) => {
    const confirmation = await tx.orderConfirmation.findUnique({
      where: { id: confirmationId },
    });

    if (!confirmation || confirmation.userId !== userId) {
      throw new Error("Invalid confirmationId for this user");
    }
    if (confirmation.used) {
      throw new Error("confirmationId has already been used");
    }
    if (confirmation.expiresAt.getTime() < Date.now()) {
      throw new Error("confirmationId has expired; run preview_order again");
    }
    if (confirmation.requiresHighValueAck && !confirmHighValue) {
      throw new Error(
        "Order exceeds ₹2,000; explicit confirmHighValue=true is required"
      );
    }

    const cart = await getCartSummary(userId);
    if (!cart.restaurant || cart.items.length === 0) {
      throw new Error("Cart is empty");
    }
    if (!cart.restaurant.isOpen) {
      throw new Error("Restaurant is closed");
    }
    if (cart.cartHash !== confirmation.cartHash) {
      throw new Error("Cart changed after preview_order; run preview_order again");
    }

    await tx.orderConfirmation.update({
      where: { id: confirmationId },
      data: { used: true },
    });

    const order = await tx.order.create({
      data: {
        userId,
        restaurantId: cart.restaurant.id,
        items: cart.items,
        totalAmount: confirmation.totalAmount,
        etaMinutes: confirmation.etaMinutes,
        status: "PLACED",
      },
    });

    const existingCart = await tx.cart.findUnique({ where: { userId } });
    if (existingCart) {
      await tx.cartItem.deleteMany({ where: { cartId: existingCart.id } });
      await tx.cart.update({
        where: { userId },
        data: { restaurantId: null },
      });
    }

    return order;
  });
}

export async function advanceOrderSimulator() {
  const activeOrders = await prisma.order.findMany({
    where: {
      status: {
        in: ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"],
      },
    },
  });

  for (const order of activeOrders) {
    const idx = ORDER_STAGES.indexOf(order.status as (typeof ORDER_STAGES)[number]);
    if (idx >= 0 && idx < ORDER_STAGES.length - 1) {
      await prisma.order.update({
        where: { id: order.id },
        data: { status: ORDER_STAGES[idx + 1] },
      });
    }
  }
}