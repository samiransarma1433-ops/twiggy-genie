
import { PrismaClient } from "../../generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import fs from "node:fs";
import path from "node:path";
import "dotenv/config";

// 1. Connect to PostgreSQL
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
});

const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

// 2. Define the data structure for restaurants
interface RestaurantData {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    description: string;
    lat: number;
    lng: number;
    rating: number;
    open_hours: string;
    is_open: boolean;
    price_band: number;
}

// 3. Define the data structure for dishes
interface DishData {
    id: string;
    restaurant_id: string;
    name: string;
    veg_type: string;
    jain_friendly: boolean;
    spice_level: number;
    allergens: string[];
    price: number;
    prep_minutes: number;
    rating: number;
}

// 4. Locate the dataset files
const dataDirectory = path.resolve(process.cwd(), "data/raw");

const restaurantsFile = path.join(dataDirectory, "restaurants.json");
const dishesFile = path.join(dataDirectory, "dishes.json");

// 5. Read JSON files
const restaurants: RestaurantData[] = JSON.parse(
    fs.readFileSync(restaurantsFile, "utf-8")
);

const dishes: DishData[] = JSON.parse(
    fs.readFileSync(dishesFile, "utf-8")
);

// 6. Import data
async function main() {
    console.log("Starting dataset import...");

    // Import restaurants first because dishes depend on restaurants
    await prisma.restaurant.createMany({
        data: restaurants.map((restaurant) => ({
            id: restaurant.id,
            name: restaurant.name,
            city: restaurant.city,
            cuisine: restaurant.cuisine,
            description: restaurant.description,
            lat: restaurant.lat,
            lng: restaurant.lng,
            rating: restaurant.rating,
            openHours: restaurant.open_hours,
            isOpen: restaurant.is_open,
            priceBand: restaurant.price_band,
        })),
        skipDuplicates: true,
    });

    console.log(`Imported ${restaurants.length} restaurants.`);

    // Import dishes
    await prisma.dish.createMany({
        data: dishes.map((dish) => ({
            id: dish.id,
            restaurantId: dish.restaurant_id,
            name: dish.name,
            vegType: dish.veg_type,
            jainFriendly: dish.jain_friendly,
            spiceLevel: dish.spice_level,
            allergens: dish.allergens,
            price: dish.price,
            prepMinutes: dish.prep_minutes,
            rating: dish.rating,
        })),
        skipDuplicates: true,
    });

    console.log(`Imported ${dishes.length} dishes.`);
    console.log("Dataset import completed successfully!");
}

// 7. Run the import
main()
    .catch((error) => {
        console.error("Dataset import failed:", error);
        process.exitCode = 1;
    })
    .finally(async () => {
        await prisma.$disconnect();
        await pool.end();
    });
