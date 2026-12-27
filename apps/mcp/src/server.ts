import express from "express";
import type { NextFunction, Request, Response } from "express";
import cors from "cors";
import "dotenv/config";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { callApi, resolveBearerToken } from "./auth.js";

const app = express();
const PORT = Number(process.env.PORT) || Number(process.env.MCP_PORT) || 5001;

app.use(
  cors({
    origin: true,
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "Accept",
      "Mcp-Session-Id",
      "MCP-Protocol-Version",
    ],
    exposedHeaders: ["Mcp-Session-Id"],
  })
);
app.use(express.json());

function toTextResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

function toErrorResult(err: unknown) {
  const message = err instanceof Error ? err.message : "Tool execution failed";
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }],
    isError: true,
  };
}

async function runTool(fn: () => Promise<unknown>) {
  try {
    const data = await fn();
    return toTextResult(data);
  } catch (err) {
    return toErrorResult(err);
  }
}

function createTwiggyMcpServer(token: string) {
  const server = new McpServer({
    name: "twiggy-mcp-server",
    version: "1.0.0",
  });

  server.tool(
    "search_restaurants",
    "Search Twiggy restaurants with diet, price, rating, and ETA filters.",
    {
      city: z.string().optional(),
      cuisine: z.string().optional(),
      veg_only: z.boolean().optional(),
      max_price: z.number().positive().optional(),
      min_rating: z.number().min(0).max(5).optional(),
      max_eta_minutes: z.number().positive().optional(),
      query: z.string().optional(),
    },
    async (args) =>
      runTool(() => {
        const params = new URLSearchParams();
        if (args.city) params.set("city", args.city);
        if (args.cuisine) params.set("cuisine", args.cuisine);
        if (args.veg_only !== undefined) params.set("vegOnly", String(args.veg_only));
        if (args.max_price !== undefined) params.set("maxPrice", String(args.max_price));
        if (args.min_rating !== undefined) params.set("minRating", String(args.min_rating));
        if (args.max_eta_minutes !== undefined) {
          params.set("maxEtaMinutes", String(args.max_eta_minutes));
        }
        if (args.query) params.set("query", args.query);

        const qs = params.toString();
        return callApi(token, qs ? `/api/restaurants?${qs}` : "/api/restaurants");
      })
  );

  server.tool(
    "get_menu",
    "Get safe dishes for a restaurant after diet and allergen guardrails.",
    {
      restaurant_id: z.string().min(1),
      max_price: z.number().positive().optional(),
      max_spice_level: z.number().int().min(1).max(5).optional(),
      query: z.string().optional(),
    },
    async ({ restaurant_id, max_price, max_spice_level, query }) =>
      runTool(() => {
        const params = new URLSearchParams();
        if (max_price !== undefined) params.set("maxPrice", String(max_price));
        if (max_spice_level !== undefined) {
          params.set("maxSpiceLevel", String(max_spice_level));
        }
        if (query) params.set("query", query);

        const qs = params.toString();
        const base = `/api/restaurants/${encodeURIComponent(restaurant_id)}/menu`;
        return callApi(token, qs ? `${base}?${qs}` : base);
      })
  );

  server.tool(
    "add_to_cart",
    "Add a dish to the authenticated user's cart after backend diet, allergen, and open-status checks.",
    {
      dish_id: z.string().min(1),
      quantity: z.number().int().positive().default(1),
      replace_cart: z.boolean().optional().default(false),
    },
    async ({ dish_id, quantity, replace_cart }) =>
      runTool(() =>
        callApi(token, "/api/cart/items", {
          method: "POST",
          body: JSON.stringify({
            dishId: dish_id,
            quantity,
            replaceCart: replace_cart,
          }),
        })
      )
  );

  server.tool(
    "view_cart",
    "View the current user's cart, subtotal, and ETA.",
    {},
    async () => runTool(() => callApi(token, "/api/cart"))
  );

  server.tool(
    "preview_order",
    "Generate a short-lived confirmationId and cart summary before placing an order.",
    {},
    async () =>
      runTool(() => callApi(token, "/api/orders/preview", { method: "POST" }))
  );

  server.tool(
    "place_order",
    "Place an order using a valid, unexpired confirmationId from preview_order.",
    {
      confirmation_id: z.string().min(1),
      confirm_high_value: z.boolean().optional().default(false),
    },
    async ({ confirmation_id, confirm_high_value }) =>
      runTool(() =>
        callApi(token, "/api/orders/place", {
          method: "POST",
          body: JSON.stringify({
            confirmationId: confirmation_id,
            confirmHighValue: confirm_high_value,
          }),
        })
      )
  );

  server.tool(
    "track_order",
    "Track an order's current lifecycle status.",
    { order_id: z.string().min(1) },
    async ({ order_id }) =>
      runTool(() => callApi(token, `/api/orders/${encodeURIComponent(order_id)}`))
  );

  server.tool(
    "cancel_order",
    "Cancel an order if it is still PLACED or ACCEPTED.",
    { order_id: z.string().min(1) },
    async ({ order_id }) =>
      runTool(() =>
        callApi(token, `/api/orders/${encodeURIComponent(order_id)}/cancel`, {
          method: "POST",
        })
      )
  );

  return server;
}

app.get("/", (_req: Request, res: Response) => {
  res.send("Twiggy MCP server is running!");
});

app.get("/health", (_req: Request, res: Response) => {
  res.status(200).json({ ok: true, service: "twiggy-mcp" });
});

app.all("/mcp", async (req: Request, res: Response) => {
  try {
    const token = await resolveBearerToken(req.header("Authorization"));
    if (!token) {
      res.status(401).json({ error: "Unauthorized: valid Bearer token required" });
      return;
    }

    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      res.status(405).json({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Method not allowed in stateless mode." },
        id: null,
      });
      return;
    }

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    const server = createTwiggyMcpServer(token);

    res.on("close", () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });

    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error("MCP request error:", err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal server error" },
        id: null,
      });
    }
  }
});

app.use((_req: Request, res: Response) => {
  res.status(404).json({ ok: false, error: "Route not found" });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (
    err instanceof SyntaxError &&
    "status" in err &&
    (err as { status?: number }).status === 400 &&
    "body" in err
  ) {
    res.status(400).json({ ok: false, error: "Invalid JSON payload" });
    return;
  }

  console.error("Unhandled MCP server error:", err);
  res.status(500).json({ ok: false, error: "Internal server error" });
});

const httpServer = app.listen(PORT, "0.0.0.0", () => {
  console.log(`Twiggy MCP server running on http://0.0.0.0:${PORT}/mcp`);
});

const shutdown = (signal: string) => {
  console.log(`Received ${signal}, shutting down...`);
  const forceExit = setTimeout(() => process.exit(0), 5000);
  forceExit.unref();

  httpServer.close(() => {
    process.exit(0);
  });
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));