import { Request, Response } from "express";
import { randomBytes } from "node:crypto";
import { prisma } from "../config/prisma.js";
import { z } from "zod";

const tokenSchema = z.object({
    diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
    allergens: z.array(z.string()).default([]),
    city: z.enum([
        "Bengaluru",
        "Mumbai",
        "Delhi",
        "Hyderabad",
        "Chennai",
        "Pune"
    ]),
    budget: z.number().positive()
});

export async function createToken(req: Request, res: Response) {
    try {
        const validation = tokenSchema.safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                success: false,
                message: "Invalid user profile",
                errors: validation.error.issues
            });
        }

        const { diet, allergens, city, budget } = validation.data;
        const token = randomBytes(32).toString("hex");

        await prisma.user.create({
            data: {
                token,
                profile: {
                    create: {
                        diet,
                        allergens,
                        city,
                        budget
                    }
                }
            }
        });

        return res.status(201).json({ token });
    } catch (error) {
        console.error("Token creation error:", error);

        return res.status(500).json({
            success: false,
            message: "Could not create user token",
            detail: error instanceof Error ? error.message : String(error)
        });
    }
}