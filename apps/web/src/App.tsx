import { useEffect, useState } from "react";
import { runGenieTurn, type ToolTrace } from "./lib/genieAgent";
import {
  addCartItem,
  cancelOrder,
  createEvalToken,
  fetchCart,
  fetchMenu,
  fetchRestaurants,
  placeOrder,
  previewOrder,
  trackOrder,
} from "./lib/twiggyClient";
import type {
  CartSummary,
  DishSummary,
  OrderPreview,
  OrderRecord,
  RestaurantSummary,
} from "./lib/twiggyClient";

interface ChatMessage {
  role: "user" | "model";
  text: string;
  traces?: ToolTrace[];
}

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;

export function App() {
  const [token, setToken] = useState("");
  const [apiKey, setApiKey] = useState(import.meta.env.VITE_GEMINI_API_KEY ?? "");
  const [diet, setDiet] = useState<(typeof DIETS)[number]>("veg");
  const [city, setCity] = useState<(typeof CITIES)[number]>("Bengaluru");
  const [allergensText, setAllergensText] = useState("peanut");
  const [budget, setBudget] = useState(500);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [busy, setBusy] = useState(false);

  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [selectedRestaurant, setSelectedRestaurant] = useState<RestaurantSummary | null>(null);
  const [dishes, setDishes] = useState<DishSummary[]>([]);
  const [cart, setCart] = useState<CartSummary | null>(null);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleMintToken = async () => {
    setError(null);
    try {
      const allergens = allergensText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const minted = await createEvalToken({ diet, allergens, city, budget });
      setToken(minted);
      setPreview(null);
      const c = await fetchCart(minted);
      setCart(c);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to mint token");
    }
  };

  const handleSearch = async () => {
    if (!token) return setError("Mint or paste a Bearer token first.");
    setError(null);
    try {
      const list = await fetchRestaurants(token, {
        vegOnly: diet === "veg" || diet === "jain",
        city,
      });
      setRestaurants(list);
      setCart(await fetchCart(token));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Search failed");
    }
  };

  const handleOpenMenu = async (r: RestaurantSummary) => {
    setError(null);
    try {
      setSelectedRestaurant(r);
      setDishes(await fetchMenu(token, r.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load menu");
    }
  };

  const handleAddDish = async (dishId: string) => {
    setError(null);
    try {
      setCart(await addCartItem(token, dishId, 1, true));
      setPreview(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Add dish blocked");
    }
  };

  const handlePreview = async () => {
    setError(null);
    try {
      setPreview(await previewOrder(token));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Preview failed");
    }
  };

  const handlePlaceOrder = async () => {
    if (!preview) return;
    setError(null);
    try {
      const placed = await placeOrder(
        token,
        preview.confirmationId,
        preview.requiresHighValueAck
      );
      setOrder(placed);
      setPreview(null);
      setCart(await fetchCart(token));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Place order failed");
    }
  };

  const handleCancelOrder = async () => {
    if (!order) return;
    setError(null);
    try {
      setOrder(await cancelOrder(token, order.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Cancel failed");
    }
  };

  const handleSendChat = async (overrideText?: string) => {
    const text = (overrideText ?? chatInput).trim();
    if (!text || busy) return;
    if (!token) return setError("Mint or paste a Bearer token first.");
    if (!apiKey.trim()) return setError("Enter your Gemini API key first.");

    setError(null);
    const confirmed = /^(yes|confirm|place order|yes, confirm)/i.test(text);
    const nextHistory: ChatMessage[] = [...messages, { role: "user", text }];
    setMessages(nextHistory);
    if (!overrideText) setChatInput("");
    setBusy(true);

    try {
      const result = await runGenieTurn({
        apiKey: apiKey.trim(),
        token,
        history: nextHistory.map((m) => ({ role: m.role, text: m.text })),
        userConfirmedOrder: confirmed,
        currentPreview: preview,
        currentOrder: order,
      });

      setMessages([
        ...nextHistory,
        { role: "model", text: result.reply, traces: result.traces },
      ]);
      setCart(result.cart);
      setPreview(result.preview);
      setOrder(result.order);
    } catch (e) {
      setMessages([
        ...nextHistory,
        { role: "model", text: e instanceof Error ? e.message : "Genie failed." },
      ]);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!order?.id || order.status === "DELIVERED" || order.status === "CANCELLED") {
      return;
    }
    const timer = setInterval(async () => {
      try {
        setOrder(await trackOrder(token, order.id));
      } catch {
        // ignore transient poll errors
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [order?.id, order?.status, token]);

  return (
    <div style={{ fontFamily: "system-ui, sans-serif", maxWidth: 1160, margin: "20px auto", padding: 16 }}>
      <h1>Twiggy Genie — AI Food Ordering</h1>

      {error && (
        <div style={{ background: "#fee2e2", color: "#991b1b", padding: 10, borderRadius: 6, marginBottom: 12 }}>
          {error}
        </div>
      )}

      {/* Auth & Profile Bar */}
      <section style={{ border: "1px solid #ddd", borderRadius: 8, padding: 12, marginBottom: 16 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
          <select value={city} onChange={(e) => setCity(e.target.value as (typeof CITIES)[number])}>
            {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={diet} onChange={(e) => setDiet(e.target.value as (typeof DIETS)[number])}>
            {DIETS.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
          <input value={allergensText} onChange={(e) => setAllergensText(e.target.value)} placeholder="allergens" />
          <input type="number" value={budget} onChange={(e) => setBudget(Number(e.target.value))} style={{ width: 80 }} />
          <button onClick={handleMintToken}>Mint Eval Token</button>
          <button onClick={handleSearch}>Search Restaurants</button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <input
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Bearer Token (click Mint Eval Token)"
            style={{ padding: 6 }}
          />
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="Gemini API Key (or set VITE_GEMINI_API_KEY)"
            style={{ padding: 6 }}
          />
        </div>
      </section>

      {/* Main Grid: Genie Chat + Live Cart */}
      <section style={{ display: "grid", gridTemplateColumns: "1.6fr 1fr", gap: 16, marginBottom: 16 }}>
        <div style={{ border: "1px solid #ddd", borderRadius: 8, padding: 14 }}>
          <h2>Genie Chat</h2>
          <div style={{ height: 320, overflowY: "auto", border: "1px solid #eee", padding: 10, marginBottom: 10 }}>
            {messages.length === 0 && (
              <p style={{ color: "#666", fontSize: 13 }}>
                Try: "Order something spicy under ₹300 in Bengaluru, no peanuts"
              </p>
            )}
            {messages.map((m, idx) => (
              <div key={idx} style={{ marginBottom: 10 }}>
                <strong>{m.role === "user" ? "You" : "Genie"}:</strong> {m.text}
                {m.traces && m.traces.length > 0 && (
                  <div style={{ fontSize: 12, color: "#4b5563", marginTop: 4 }}>
                    Tools:{" "}
                    {m.traces.map((t, i) => (
                      <span
                        key={i}
                        style={{
                          background: t.ok ? "#dcfce7" : "#fee2e2",
                          padding: "2px 6px",
                          borderRadius: 4,
                          marginRight: 6,
                        }}
                      >
                        {t.name} ({t.ok ? "ok" : "err"})
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSendChat()}
              placeholder="Ask Genie to order food..."
              style={{ flex: 1, padding: 8 }}
            />
            <button onClick={() => handleSendChat()} disabled={busy}>
              {busy ? "Thinking..." : "Send"}
            </button>
          </div>
        </div>

        {/* Live Cart & Order Tracker */}
        <div style={{ border: "1px solid #ddd", borderRadius: 8, padding: 14 }}>
          <h2>Live Cart & Order</h2>
          {cart ? (
            <div style={{ marginBottom: 12 }}>
              <strong>{cart.restaurant?.name ?? "Cart is empty"}</strong> — Subtotal ₹{cart.subtotal} (ETA {cart.etaMinutes}m)
              {cart.items.length > 0 && (
                <ul style={{ paddingLeft: 18, fontSize: 13 }}>
                  {cart.items.map((item) => (
                    <li key={item.dishId}>
                      {item.name} × {item.quantity} = ₹{item.lineTotal}
                    </li>
                  ))}
                </ul>
              )}
              {cart.items.length > 0 && !preview && (
                <button onClick={handlePreview}>Preview Order</button>
              )}
            </div>
          ) : (
            <p style={{ color: "#666", fontSize: 13 }}>No cart loaded yet.</p>
          )}

          {preview && (
            <div style={{ background: "#fef9c3", border: "1px solid #eab308", padding: 10, borderRadius: 6, marginBottom: 12 }}>
              <div><strong>Preview:</strong> {preview.confirmationId}</div>
              <div><strong>Total:</strong> ₹{preview.totalAmount} (Delivery ₹{preview.deliveryFee})</div>
              {preview.requiresHighValueAck && (
                <div style={{ color: "#991b1b", fontSize: 12 }}>High-value order above ₹2,000</div>
              )}
              <button
                style={{ marginTop: 8, marginRight: 8 }}
                onClick={() => handleSendChat("yes, confirm and place order")}
                disabled={busy}
              >
                Confirm via Genie
              </button>
              <button style={{ marginTop: 8 }} onClick={handlePlaceOrder}>
                Place Directly
              </button>
            </div>
          )}

          {order && (
            <div style={{ background: "#dcfce7", padding: 10, borderRadius: 6 }}>
              <div><strong>Order:</strong> {order.id}</div>
              <div><strong>Status:</strong> {order.status}</div>
              <div><strong>Total:</strong> ₹{order.totalAmount}</div>
              {(order.status === "PLACED" || order.status === "ACCEPTED") && (
                <button onClick={handleCancelOrder} style={{ marginTop: 6 }}>
                  Cancel Order
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Catalog Browser */}
      <section style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <div style={{ border: "1px solid #ddd", borderRadius: 8, padding: 14 }}>
          <h3>Restaurants ({restaurants.length})</h3>
          <ul style={{ paddingLeft: 18, maxHeight: 220, overflow: "auto", fontSize: 13 }}>
            {restaurants.slice(0, 20).map((r) => (
              <li key={r.id} style={{ marginBottom: 6 }}>
                <strong>{r.id}</strong> — {r.name} ({r.cuisine}, ⭐ {r.rating}, ETA {r.etaMinutes}m){" "}
                <button onClick={() => handleOpenMenu(r)}>Menu</button>
              </li>
            ))}
          </ul>
        </div>
        <div style={{ border: "1px solid #ddd", borderRadius: 8, padding: 14 }}>
          <h3>Safe Menu {selectedRestaurant ? `— ${selectedRestaurant.name}` : ""}</h3>
          <ul style={{ paddingLeft: 18, maxHeight: 220, overflow: "auto", fontSize: 13 }}>
            {dishes.map((d) => (
              <li key={d.id} style={{ marginBottom: 6 }}>
                <strong>{d.id}</strong> — {d.name} (₹{d.price}){" "}
                <button onClick={() => handleAddDish(d.id)}>Add</button>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}

export default App;