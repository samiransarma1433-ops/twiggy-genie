import { Router, Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { requireBearerAuth } from "../middleware/auth.js";
import {
  addDishToCart,
  getCartSummary,
  getMenuForUser,
  placeOrderForUser,
  previewOrderForUser,
  searchRestaurants,
} from "../services/commerceService.js";

const router = Router();

// All commerce routes require a per-user bearer token
router.use(requireBearerAuth);

// GET /api/restaurants
router.get("/restaurants", async (req: Request, res: Response) => {
  try {
    const user = req.authUser!;
    const city = typeof req.query.city === "string" ? req.query.city : undefined;
    const cuisine = typeof req.query.cuisine === "string" ? req.query.cuisine : undefined;
    const vegOnly = req.query.vegOnly === "true";
    const maxPrice =
      typeof req.query.maxPrice === "string" ? Number(req.query.maxPrice) : undefined;
    const minRating =
      typeof req.query.minRating === "string" ? Number(req.query.minRating) : undefined;
    const maxEtaMinutes =
      typeof req.query.maxEtaMinutes === "string"
        ? Number(req.query.maxEtaMinutes)
        : undefined;
    const query = typeof req.query.query === "string" ? req.query.query : undefined;

    const restaurants = await searchRestaurants(user.id, {
      city,
      cuisine,
      vegOnly: Number.isNaN(vegOnly) ? false : vegOnly,
      maxPrice: maxPrice !== undefined && !Number.isNaN(maxPrice) ? maxPrice : undefined,
      minRating: minRating !== undefined && !Number.isNaN(minRating) ? minRating : undefined,
      maxEtaMinutes:
        maxEtaMinutes !== undefined && !Number.isNaN(maxEtaMinutes)
          ? maxEtaMinutes
          : undefined,
      query,
    });

    return res.status(200).json({ restaurants });
  } catch (error) {
    console.error("Search restaurants error:", error);
    return res.status(500).json({ success: false, message: "Failed to search restaurants" });
  }
});

// GET /api/restaurants/:id/menu
router.get("/restaurants/:id/menu", async (req: Request, res: Response) => {
  try {
    const user = req.authUser!;
    const restaurantId = String(req.params.id);
    const maxPrice =
      typeof req.query.maxPrice === "string" ? Number(req.query.maxPrice) : undefined;
    const maxSpiceLevel =
      typeof req.query.maxSpiceLevel === "string"
        ? Number(req.query.maxSpiceLevel)
        : undefined;
    const query = typeof req.query.query === "string" ? req.query.query : undefined;

    const menu = await getMenuForUser(user.id, restaurantId, {
      maxPrice: maxPrice !== undefined && !Number.isNaN(maxPrice) ? maxPrice : undefined,
      maxSpiceLevel:
        maxSpiceLevel !== undefined && !Number.isNaN(maxSpiceLevel)
          ? maxSpiceLevel
          : undefined,
      query,
    });

    if (!menu) {
      return res.status(404).json({ success: false, message: "Restaurant not found" });
    }

    return res.status(200).json(menu);
  } catch (error) {
    console.error("Get menu error:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch menu" });
  }
});

// GET /api/cart
router.get("/cart", async (req: Request, res: Response) => {
  try {
    const cart = await getCartSummary(req.authUser!.id);
    return res.status(200).json(cart);
  } catch (error) {
    console.error("Get cart error:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch cart" });
  }
});

const addCartItemSchema = z.object({
  dishId: z.string().min(1),
  quantity: z.number().int().positive().default(1),
  replaceCart: z.boolean().optional().default(false),
});

// POST /api/cart/items
router.post("/cart/items", async (req: Request, res: Response) => {
  try {
    const parsed = addCartItemSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid cart item payload",
        errors: parsed.error.issues,
      });
    }

    const cart = await addDishToCart(
      req.authUser!.id,
      parsed.data.dishId,
      parsed.data.quantity,
      parsed.data.replaceCart
    );
    return res.status(200).json(cart);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to add item to cart";
    return res.status(400).json({ success: false, message });
  }
});

// POST /api/orders/preview
router.post("/orders/preview", async (req: Request, res: Response) => {
  try {
    const preview = await previewOrderForUser(req.authUser!.id);
    return res.status(200).json(preview);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to preview order";
    return res.status(400).json({ success: false, message });
  }
});

const placeOrderSchema = z.object({
  confirmationId: z.string().min(1),
  confirmHighValue: z.boolean().optional().default(false),
});

// POST /api/orders/place
router.post("/orders/place", async (req: Request, res: Response) => {
  try {
    const parsed = placeOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid order placement payload",
        errors: parsed.error.issues,
      });
    }

    const order = await placeOrderForUser(
      req.authUser!.id,
      parsed.data.confirmationId,
      parsed.data.confirmHighValue
    );
    return res.status(201).json({ order });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to place order";
    return res.status(400).json({ success: false, message });
  }
});

// GET /api/orders/:id
router.get("/orders/:id", async (req: Request, res: Response) => {
  try {
    const order = await prisma.order.findFirst({
      where: {
        id: String(req.params.id),
        userId: req.authUser!.id,
      },
      include: { restaurant: { select: { id: true, name: true, city: true } } },
    });

    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    return res.status(200).json({ order });
  } catch (error) {
    console.error("Track order error:", error);
    return res.status(500).json({ success: false, message: "Failed to track order" });
  }
});

// POST /api/orders/:id/cancel
router.post("/orders/:id/cancel", async (req: Request, res: Response) => {
  try {
    const order = await prisma.order.findFirst({
      where: {
        id: String(req.params.id),
        userId: req.authUser!.id,
      },
    });

    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    if (order.status !== "PLACED" && order.status !== "ACCEPTED") {
      return res.status(400).json({
        success: false,
        message: `Cannot cancel order once status is ${order.status}`,
      });
    }

    const updated = await prisma.order.update({
      where: { id: order.id },
      data: { status: "CANCELLED" },
    });

    return res.status(200).json({ order: updated });
  } catch (error) {
    console.error("Cancel order error:", error);
    return res.status(500).json({ success: false, message: "Failed to cancel order" });
  }
});

export default router;