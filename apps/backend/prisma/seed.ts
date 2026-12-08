import { PrismaClient, BookingStatus, StaffRole } from "@prisma/client";
import { randomUUID } from "node:crypto";

const prisma = new PrismaClient();

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

// Small deterministic RNG so every seed run produces the same dataset.
function mulberry32(seed: number) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(42);
const pick = <T,>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];

/** A Date at (today + dayOffset) at the given local time. */
function at(dayOffset: number, hour: number, minute = 0): Date {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, minute, 0, 0);
  return d;
}

const addMinutes = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

/** createdAt that keeps analytics by created_at in the same week as the visit:
 *  past bookings were "created" ~a day before the visit; today's/future ones
 *  were created a few hours before (never in the future). */
function createdAtFor(start: Date, dayOffset: number): Date {
  if (dayOffset < 0) return addMinutes(start, -26 * 60);
  const candidate = addMinutes(start, -3 * 60);
  const latest = addMinutes(new Date(), -30);
  return candidate < latest ? candidate : latest;
}

/* ------------------------------------------------------------------ */
/* Static data                                                         */
/* ------------------------------------------------------------------ */

const CATEGORIES = [
  { name: "Barbershop", icon: "💈" },
  { name: "Beauty Salon", icon: "💇" },
  { name: "Car Wash", icon: "🚗" },
  { name: "Dental Clinic", icon: "🦷" },
  { name: "Fitness", icon: "🏋️" },
  { name: "Auto Service", icon: "🔧" },
  { name: "Spa & Massage", icon: "💆" },
];

type Person = { name: string; email: string; phone: string };
const person = (name: string, emailName: string, phoneTail: string): Person => ({
  name,
  email: `${emailName}@gmail.com`,
  phone: `+998 9${phoneTail}`,
});

const ADMIN = person("Muhammad Abduqayumov", "admin.noq", "4 698 25 52");

const OWNERS: Person[] = [
  person("Jasur Karimov", "jasur.karimov", "0 123 45 01"),
  person("Malika Rahimova", "malika.rahimova", "1 234 56 02"),
  person("Timur Aliyev", "timur.aliyev", "3 345 67 03"),
  person("Nodira Saidova", "nodira.saidova", "4 456 78 04"),
  person("Sardor Usmonov", "sardor.usmonov", "5 567 89 05"),
  person("Bekzod Tursunov", "bekzod.tursunov", "7 678 90 06"),
  person("Sevara Nazarova", "sevara.nazarova", "8 789 01 07"),
  person("Otabek Yusupov", "otabek.yusupov", "9 890 12 08"),
];

const STAFF_PEOPLE: Person[] = [
  person("Sherzod Ergashev", "sherzod.ergashev", "0 901 23 09"),
  person("Aziz Holmurodov", "aziz.holmurodov", "1 012 34 10"),
  person("Kamola Azimova", "kamola.azimova", "3 123 45 11"),
  person("Dilnoza Karimova", "dilnoza.karimova", "4 234 56 12"),
  person("Rustam Sobirov", "rustam.sobirov", "5 345 67 13"),
];

const CUSTOMERS: Person[] = [
  person("Ulugbek Mirzayev", "ulugbek.mirzayev", "7 456 78 14"),
  person("Doniyor Abdullayev", "doniyor.abdullayev", "8 567 89 15"),
  person("Kamron Saidov", "kamron.saidov", "9 678 90 16"),
  person("Nodir Qodirov", "nodir.qodirov", "0 789 01 17"),
  person("Zarina Umarova", "zarina.umarova", "1 890 12 18"),
  person("Madina Tosheva", "madina.tosheva", "3 901 23 19"),
  person("Gulnoza Rashidova", "gulnoza.rashidova", "4 012 34 20"),
  person("Laylo Hamidova", "laylo.hamidova", "5 123 45 21"),
  person("Feruza Olimova", "feruza.olimova", "7 234 56 22"),
  person("Jahongir Rakhimov", "jahongir.rakhimov", "8 345 67 23"),
  person("Shahzod Normurodov", "shahzod.normurodov", "9 456 78 24"),
  person("Diyora Sultanova", "diyora.sultanova", "0 567 89 25"),
];

type ServiceDef = { name: string; price: number; durationMin: number; description?: string };
type ShopDef = {
  name: string;
  category: string;
  address: string;
  phone: string;
  description: string;
  services: ServiceDef[];
  extraStaff: number; // how many STAFF_PEOPLE join this shop besides the owner
};

const SHOPS: ShopDef[] = [
  {
    name: "Sartarosh Barbershop",
    category: "Barbershop",
    address: "Mirzo Ulugbek district, Buyuk Ipak Yuli street 45, Tashkent",
    phone: "+998 71 200 45 45",
    description: "Classic and modern cuts, beard styling, royal shave. Walk-ins welcome.",
    services: [
      { name: "Haircut", price: 60000, durationMin: 45 },
      { name: "Haircut + Beard", price: 90000, durationMin: 60 },
      { name: "Beard Trim", price: 40000, durationMin: 30 },
      { name: "Royal Shave", price: 50000, durationMin: 40 },
      { name: "Kids Haircut", price: 45000, durationMin: 30 },
    ],
    extraStaff: 2,
  },
  {
    name: "Malika Beauty Salon",
    category: "Beauty Salon",
    address: "Amir Temur Avenue 12, Tashkent",
    phone: "+998 71 200 12 12",
    description: "Hair, nails and skincare studio in the city centre.",
    services: [
      { name: "Manicure", price: 120000, durationMin: 60 },
      { name: "Pedicure", price: 150000, durationMin: 75 },
      { name: "Hair Coloring", price: 350000, durationMin: 120 },
      { name: "Facial Treatment", price: 200000, durationMin: 60 },
    ],
    extraStaff: 2,
  },
  {
    name: "AquaShine Car Wash",
    category: "Car Wash",
    address: "Taras Shevchenko street 8, Tashkent",
    phone: "+998 71 200 88 08",
    description: "Contactless wash, wax and full interior detailing.",
    services: [
      { name: "Express Wash", price: 80000, durationMin: 30 },
      { name: "Wash + Wax", price: 150000, durationMin: 60 },
      { name: "Interior Detailing", price: 400000, durationMin: 180 },
    ],
    extraStaff: 1,
  },
  {
    name: "DentaMed Clinic",
    category: "Dental Clinic",
    address: "Shota Rustaveli street 27, Tashkent",
    phone: "+998 71 200 27 27",
    description: "Family dental clinic: therapy, cleaning and prosthetics.",
    services: [
      { name: "Consultation", price: 100000, durationMin: 30 },
      { name: "Teeth Cleaning", price: 300000, durationMin: 60 },
      { name: "Tooth Filling", price: 450000, durationMin: 60 },
    ],
    extraStaff: 1,
  },
  {
    name: "Titan Gym",
    category: "Fitness",
    address: "Yunusobod district, Amir Temur Avenue 101, Tashkent",
    phone: "+998 71 200 10 10",
    description: "Strength and cardio zones, personal coaching.",
    services: [
      { name: "Day Pass", price: 50000, durationMin: 120 },
      { name: "Personal Training", price: 150000, durationMin: 60 },
      { name: "Group Class", price: 70000, durationMin: 60 },
    ],
    extraStaff: 0,
  },
  {
    name: "PitStop Auto Service",
    category: "Auto Service",
    address: "Sergeli district, Yangi Sergeli street 3, Tashkent",
    phone: "+998 71 200 33 03",
    description: "Maintenance, diagnostics and brake service for all makes.",
    services: [
      { name: "Oil Change", price: 200000, durationMin: 45 },
      { name: "Computer Diagnostics", price: 100000, durationMin: 30 },
      { name: "Brake Service", price: 350000, durationMin: 90 },
    ],
    extraStaff: 0,
  },
  {
    name: "Lola Nail Studio",
    category: "Beauty Salon",
    address: "Mirabad district, Nukus street 19, Tashkent",
    phone: "+998 71 200 19 19",
    description: "Gel manicure, nail art and pedicure.",
    services: [
      { name: "Gel Manicure", price: 180000, durationMin: 90 },
      { name: "Nail Art", price: 220000, durationMin: 120 },
      { name: "Pedicure", price: 160000, durationMin: 60 },
    ],
    extraStaff: 0,
  },
  {
    name: "Relax Spa",
    category: "Spa & Massage",
    address: "Yakkasaroy district, Bobur street 55, Tashkent",
    phone: "+998 71 200 55 55",
    description: "Massage, hammam and relaxation programs.",
    services: [
      { name: "Classic Massage", price: 250000, durationMin: 60 },
      { name: "Stone Therapy", price: 320000, durationMin: 75 },
      { name: "Hammam Program", price: 400000, durationMin: 120 },
    ],
    extraStaff: 0,
  },
];

/* Flagship shop (Sartarosh Barbershop) booking plan, built around "now":
 * [hour of day, status] per day offset. Counts follow the requested shape:
 * -2d: 3, -1d: 3, today: 5, +1d: 2 — plus a completed tail into last week
 * so this-week vs last-week analytics has something to compare. */
const FLAGSHIP_PLAN: { day: number; entries: [number, BookingStatus][] }[] = [
  { day: -9, entries: [[10, BookingStatus.COMPLETED]] },
  { day: -8, entries: [[11, BookingStatus.COMPLETED], [15, BookingStatus.COMPLETED]] },
  { day: -7, entries: [[10, BookingStatus.COMPLETED], [16, BookingStatus.COMPLETED]] },
  { day: -6, entries: [[9, BookingStatus.COMPLETED], [13, BookingStatus.COMPLETED], [17, BookingStatus.CANCELLED]] },
  { day: -5, entries: [[11, BookingStatus.COMPLETED], [14, BookingStatus.COMPLETED]] },
  { day: -4, entries: [[10, BookingStatus.COMPLETED], [12, BookingStatus.COMPLETED], [16, BookingStatus.NO_SHOW]] },
  { day: -3, entries: [[9, BookingStatus.COMPLETED], [13, BookingStatus.COMPLETED], [18, BookingStatus.COMPLETED]] },
  { day: -2, entries: [[10, BookingStatus.COMPLETED], [14, BookingStatus.COMPLETED], [16, BookingStatus.CANCELLED]] },
  { day: -1, entries: [[9, BookingStatus.COMPLETED], [12, BookingStatus.COMPLETED], [17, BookingStatus.COMPLETED]] },
  {
    day: 0,
    entries: [
      [9, BookingStatus.COMPLETED],
      [11, BookingStatus.CONFIRMED],
      [13, BookingStatus.CONFIRMED],
      [15, BookingStatus.PENDING],
      [17, BookingStatus.CONFIRMED],
    ],
  },
  { day: 1, entries: [[10, BookingStatus.CONFIRMED], [15, BookingStatus.PENDING]] },
  { day: 2, entries: [[11, BookingStatus.CONFIRMED], [16, BookingStatus.CONFIRMED]] },
  { day: 3, entries: [[12, BookingStatus.CONFIRMED]] },
];

/* Lighter scatter for the other shops: [day offset, hour, status]. */
const OTHER_PLAN: [number, number, BookingStatus][] = [
  [-5, 10, BookingStatus.COMPLETED],
  [-3, 12, BookingStatus.COMPLETED],
  [-1, 11, BookingStatus.COMPLETED],
  [-1, 15, BookingStatus.CANCELLED],
  [0, 10, BookingStatus.CONFIRMED],
  [0, 14, BookingStatus.PENDING],
  [1, 12, BookingStatus.CONFIRMED],
  [2, 16, BookingStatus.CONFIRMED],
];

const REVIEW_COMMENTS = [
  "Great service, no waiting at all.",
  "Booked in a minute, everything on time.",
  "Very clean place and friendly staff.",
  "Good quality, will come again.",
  "Exactly what I booked, no surprises.",
  "A bit crowded but the result is great.",
  "Best experience with online booking so far.",
  "Professional work, fair price.",
];

/* ------------------------------------------------------------------ */
/* Seed                                                                */
/* ------------------------------------------------------------------ */

async function main() {
  console.log("🌱 Seeding noQ database...");

  // 1. Wipe existing data (children first, so re-running is safe)
  await prisma.booking.deleteMany();
  await prisma.review.deleteMany();
  await prisma.favoriteService.deleteMany();
  await prisma.favoriteShop.deleteMany();
  await prisma.shopBlock.deleteMany();
  await prisma.shopSchedule.deleteMany();
  await prisma.staff.deleteMany();
  await prisma.service.deleteMany();
  await prisma.shop.deleteMany();
  await prisma.shopCategory.deleteMany();
  await prisma.user.deleteMany();

  // 2. Users: 1 admin + 8 owners + 5 staff + 12 customers = 26
  const makeUser = async (p: Person, role?: "ADMIN") =>
    prisma.user.create({
      data: {
        id: randomUUID(), // User.id has no @default in the schema — we generate it
        email: p.email,
        name: p.name,
        phoneNumber: p.phone,
        ...(role ? { role } : {}),
      },
    });

  const admin = await makeUser(ADMIN, "ADMIN");
  const owners = await Promise.all(OWNERS.map((p) => makeUser(p)));
  const staffPeople = await Promise.all(STAFF_PEOPLE.map((p) => makeUser(p)));
  const customers = await Promise.all(CUSTOMERS.map((p) => makeUser(p)));
  console.log(`👤 Users: ${2 + owners.length + staffPeople.length + customers.length - 1} created (1 admin, ${owners.length} owners, ${staffPeople.length} staff, ${customers.length} customers)`);

  // 3. Categories
  const categories: Record<string, string> = {};
  for (const c of CATEGORIES) {
    const created = await prisma.shopCategory.create({ data: c });
    categories[c.name] = created.id;
  }

  // 4. Shops + services + schedules + staff
  type ShopCtx = {
    id: string;
    name: string;
    services: { id: string; name: string; price: number; durationMin: number }[];
    staffIds: string[];
  };
  const shops: ShopCtx[] = [];
  let staffCursor = 0;

  for (let i = 0; i < SHOPS.length; i++) {
    const def = SHOPS[i];
    const owner = owners[i];
    const shop = await prisma.shop.create({
      data: {
        name: def.name,
        description: def.description,
        address: def.address,
        phone: def.phone,
        categoryId: categories[def.category],
        ownerId: owner.id,
      },
    });

    const services = [];
    for (const s of def.services) {
      const created = await prisma.service.create({
        data: { name: s.name, price: s.price, durationMin: s.durationMin, description: s.description, shopId: shop.id },
      });
      services.push({ id: created.id, name: s.name, price: s.price, durationMin: s.durationMin });
    }

    // Schedule: Mon–Sat 09:00–20:00, Sun 10:00–18:00 (dayOfWeek: 0 = Sunday)
    for (let day = 0; day <= 6; day++) {
      await prisma.shopSchedule.create({
        data: {
          shopId: shop.id,
          dayOfWeek: day,
          startTime: day === 0 ? "10:00" : "09:00",
          endTime: day === 0 ? "18:00" : "20:00",
        },
      });
    }

    // Staff: the owner (OWNER) + extra staff members.
    // NOTE: Booking.staffId references the Staff ROW's id, not the user's id —
    // so we collect the created Staff records' ids here.
    const staffIds: string[] = [];
    const ownerStaff = await prisma.staff.create({ data: { userId: owner.id, shopId: shop.id, role: StaffRole.OWNER } });
    staffIds.push(ownerStaff.id);
    for (let k = 0; k < def.extraStaff && staffCursor < staffPeople.length; k++) {
      const sp = staffPeople[staffCursor++];
      const staffRow = await prisma.staff.create({ data: { userId: sp.id, shopId: shop.id, role: StaffRole.STAFF } });
      staffIds.push(staffRow.id);
    }

    shops.push({ id: shop.id, name: def.name, services, staffIds });
  }
  console.log(`🏪 Shops: ${shops.length} created with services, schedules and staff`);

  // 5. Bookings
  let bookingCount = 0;
  let customerCursor = 0;
  const nextCustomer = () => customers[customerCursor++ % customers.length];

  async function addBooking(
    shop: ShopCtx,
    dayOffset: number,
    hour: number,
    status: BookingStatus,
  ) {
    const service = pick(shop.services);
    const start = at(dayOffset, hour, pick([0, 30]));
    const booking = await prisma.booking.create({
      data: {
        userId: nextCustomer().id,
        shopId: shop.id,
        serviceId: service.id,
        staffId: pick(shop.staffIds),
        startTime: start,
        endTime: addMinutes(start, service.durationMin),
        status,
        // Snapshot fields the schema keeps on the booking itself:
        serviceName: service.name,
        servicePrice: service.price,
        createdAt: createdAtFor(start, dayOffset),
        ...(status === BookingStatus.CANCELLED
          ? { cancelledAt: addMinutes(start, -120), cancellationReason: "Client asked to reschedule" }
          : {}),
      },
    });
    bookingCount++;
    return booking;
  }

  // 5a. Flagship shop — the concentrated plan around "now"
  const flagship = shops[0];
  for (const dayPlan of FLAGSHIP_PLAN) {
    for (const [hour, status] of dayPlan.entries) {
      await addBooking(flagship, dayPlan.day, hour, status);
    }
  }

  // 5b. Every other shop gets the lighter scatter
  for (const shop of shops.slice(1)) {
    for (const [dayOffset, hour, status] of OTHER_PLAN) {
      await addBooking(shop, dayOffset, hour, status);
    }
  }
  console.log(`📅 Bookings: ${bookingCount} created (flagship shop concentrated around today)`);

  // 6. Reviews on the flagship and a few other shops
  const reviewTargets = [shops[0], shops[0], shops[0], shops[0], shops[1], shops[1], shops[2], shops[3], shops[5], shops[7]];
  const ratings = [5, 5, 4, 5, 5, 4, 3, 5, 4, 5];
  for (let i = 0; i < reviewTargets.length; i++) {
    const shop = reviewTargets[i];
    await prisma.review.create({
      data: {
        rating: ratings[i],
        comment: REVIEW_COMMENTS[i % REVIEW_COMMENTS.length],
        userId: nextCustomer().id,
        shopId: shop.id,
        serviceId: pick(shop.services).id,
        createdAt: at(-(1 + (i % 6)), 12),
      },
    });
  }

  // 7. Favorites
  for (let i = 0; i < customers.length; i++) {
    const shop = shops[i % shops.length];
    await prisma.favoriteShop.create({ data: { userId: customers[i].id, shopId: shop.id } });
    await prisma.favoriteService.create({
      data: { userId: customers[i].id, serviceId: pick(shop.services).id },
    });
  }

  // 8. One schedule block on the flagship: lunch break tomorrow, 13:00–14:00
  await prisma.shopBlock.create({
    data: {
      shopId: flagship.id,
      startTime: at(1, 13),
      endTime: at(1, 14),
      reason: "Lunch break",
    },
  });

  console.log("⭐ Reviews, favorites and a shop block created");
  console.log(`✅ Done. Admin login email: ${admin.email}`);
}

main()
  .catch((e) => {
    console.error("❌ Seed failed:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
