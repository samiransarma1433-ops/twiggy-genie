import express from "express";
import type { NextFunction, Request, Response } from "express";
import cors from "cors";
import { prisma } from "./config/prisma.js";
import evalRoutes from "./routes/evalRoutes.js";
import commerceRoutes from "./routes/commerceRoutes.js";
import { advanceOrderSimulator } from "./services/commerceService.js";

const app = express();
const PORT = Number(process.env.PORT) || 5000;
const SIMULATOR_TICK_MS = Number(process.env.SIMULATOR_TICK_MS) || 20000;

app.use(cors());
app.use(express.json());

app.get("/", (_req, res) => {
  res.send("Twiggy Commerce API is running!");
});

app.get("/health", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "Twiggy API is healthy",
    timestamp: new Date(),
  });
});

app.get("/db-check", async (_req, res) => {
  try {
    const restaurantCount = await prisma.restaurant.count();
    const dishCount = await prisma.dish.count();

    res.status(200).json({
      success: true,
      message: "Database connected successfully!",
      restaurantCount,
      dishCount,
    });
  } catch (error) {
    console.error("Database connection error:", error);
    res.status(500).json({
      success: false,
      message: "Database connection failed",
    });
  }
});

app.use("/api/eval", evalRoutes);
app.use("/api", commerceRoutes);

app.use((_req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
  });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (
    err instanceof SyntaxError &&
    "status" in err &&
    (err as { status?: number }).status === 400 &&
    "body" in err
  ) {
    res.status(400).json({
      success: false,
      message: "Invalid JSON payload",
    });
    return;
  }

  console.error("Unhandled server error:", err);
  res.status(500).json({
    success: false,
    message: "Internal server error",
  });
});

let simulatorRunning = false;
const simulatorTimer = setInterval(async () => {
  if (simulatorRunning) return;
  simulatorRunning = true;
  try {
    await advanceOrderSimulator();
  } catch (err) {
    console.error("Order simulator tick failed:", err);
  } finally {
    simulatorRunning = false;
  }
}, SIMULATOR_TICK_MS);

const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on http://0.0.0.0:${PORT}`);
});

const shutdown = (signal: string) => {
  console.log(`Received ${signal}, shutting down...`);
  clearInterval(simulatorTimer);
  const forceExit = setTimeout(() => process.exit(0), 5000);
  forceExit.unref();

  server.close(async () => {
    await prisma.$disconnect().catch((err) => {
      console.error("Prisma disconnect error:", err);
    });
    process.exit(0);
  });
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));