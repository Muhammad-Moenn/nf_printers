import "dotenv/config";
import { PrismaClient } from "@prisma/client";

async function main() {
  const prisma = new PrismaClient();
  const rows = await prisma.service.findMany({
    select: {
      name: true,
      slug: true,
      category: true,
      features: true,
      options: true,
      idealFor: true,
      imageUrl: true,
      isActive: true,
    },
  });
  console.log(JSON.stringify(rows, null, 2));
  await prisma.$disconnect();
}

void main();
