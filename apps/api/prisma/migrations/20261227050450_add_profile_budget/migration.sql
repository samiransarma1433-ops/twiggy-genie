/*
  Warnings:

  - Added the required column `budget` to the `Profile` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "Profile" ADD COLUMN     "budget" INTEGER NOT NULL;
