const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:5000";

export interface RestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  rating: number;
  isOpen: boolean;
  priceBand: number;
  etaMinutes: number;
  matchingSafeDishCount: number;
}

export interface DishSummary {
  id: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
  etaMinutes: number;
  safeForUser: boolean;
}

export interface CartSummary {
  restaurant: { id: string; name: string; isOpen: boolean } | null;
  items: Array<{
    dishId: string;
    name: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  subtotal: number;
  etaMinutes: number;
  cartHash: string;
}

export interface OrderPreview {
  confirmationId: string;
  restaurant: { id: string; name: string; isOpen: boolean };
  items: CartSummary["items"];
  subtotal: number;
  deliveryFee: number;
  totalAmount: number;
  etaMinutes: number;
  requiresHighValueAck: boolean;
  expiresAt: string;
}

export interface OrderRecord {
  id: string;
  status: string;
  totalAmount: number;
  etaMinutes: number;
  items: CartSummary["items"];
}

export async function createEvalToken(input: {
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  city: "Bengaluru" | "Mumbai" | "Delhi" | "Hyderabad" | "Chennai" | "Pune";
  budget: number;
}): Promise<string> {
  const res = await fetch(`${API_BASE}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message ?? "Failed to mint token");
  return data.token as string;
}

export async function fetchRestaurants(
  token: string,
  options?: { vegOnly?: boolean; city?: string; query?: string }
): Promise<RestaurantSummary[]> {
  const params = new URLSearchParams();
  if (options?.vegOnly) params.set("vegOnly", "true");
  if (options?.city) params.set("city", options.city);
  if (options?.query) params.set("query", options.query);

  const res = await fetch(`${API_BASE}/api/restaurants?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message ?? "Failed to load restaurants");
  return data.restaurants as RestaurantSummary[];
}

export async function fetchMenu(token: string, restaurantId: string): Promise<DishSummary[]> {
  const res = await fetch(
    `${API_BASE}/api/restaurants/${encodeURIComponent(restaurantId)}/menu`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.message ?? "Failed to load menu");
  return (data.dishes ?? []) as DishSummary[];
}

export async function fetchCart(token: string): Promise<CartSummary> {
  const res = await fetch(`${API_BASE}/api/cart`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message ?? "Failed to load cart");
  return data as CartSummary;
}

export async function addCartItem(
  token: string,
  dishId: string,
  quantity = 1,
  replaceCart = false
): Promise<CartSummary> {
  const res = await fetch(`${API_BASE}/api/cart/items`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ dishId, quantity, replaceCart }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message ?? "Failed to add item");
  return data as CartSummary;
}

export async function previewOrder(token: string): Promise<OrderPreview> {
  const res = await fetch(`${API_BASE}/api/orders/preview`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message ?? "Failed to preview order");
  return data as OrderPreview;
}

export async function placeOrder(
  token: string,
  confirmationId: string,
  confirmHighValue = false
): Promise<OrderRecord> {
  const res = await fetch(`${API_BASE}/api/orders/place`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ confirmationId, confirmHighValue }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message ?? "Failed to place order");
  return data.order as OrderRecord;
}

export async function trackOrder(token: string, orderId: string): Promise<OrderRecord> {
  const res = await fetch(`${API_BASE}/api/orders/${encodeURIComponent(orderId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message ?? "Failed to track order");
  return data.order as OrderRecord;
}

export async function cancelOrder(token: string, orderId: string): Promise<OrderRecord> {
  const res = await fetch(`${API_BASE}/api/orders/${encodeURIComponent(orderId)}/cancel`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message ?? "Failed to cancel order");
  return data.order as OrderRecord;
}