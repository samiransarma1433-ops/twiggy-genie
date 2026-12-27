import { NextFunction, Request, Response } from "express";
import { prisma } from "../config/prisma.js";

export interface AuthenticatedUser {
  id: string;
  token: string;
  profile: {
    id: string;
    userId: string;
    diet: string;
    allergens: string[];
    city: string;
    address: string | null;
    budget: number;
  } | null;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
    }
  }
}

export async function requireBearerAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const header = req.header("Authorization");
    if (!header || !header.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Missing or malformed Authorization bearer token",
      });
    }

    const token = header.slice("Bearer ".length).trim();
    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Empty bearer token",
      });
    }

    const user = await prisma.user.findUnique({
      where: { token },
      include: { profile: true },
    });

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Invalid bearer token",
      });
    }

    req.authUser = user;
    return next();
  } catch (error) {
    console.error("Auth middleware error:", error);
    return res.status(500).json({
      success: false,
      message: "Authentication check failed",
    });
  }
}