/**
 * FoodWeb Development & Demonstration Seed Script
 *
 * Clearly labelled seed data for local development, QA verification, and admin bootstrapping.
 * Run via: npm run seed
 */
import { connectDB, disconnectDB } from '../config/db.js';
import { User } from '../models/User.js';
import { Restaurant } from '../models/Restaurant.js';
import { Category } from '../models/Category.js';
import { MenuItem } from '../models/MenuItem.js';
import { Coupon } from '../models/Coupon.js';
import { Address } from '../models/Address.js';
import { PlatformSettings } from '../models/PlatformSettings.js';
import { APPROVAL_STATUS, FOOD_TYPE, ROLES } from './constants.js';

export async function runSeed({ silent = false } = {}) {
  const log = (...args) => {
    if (!silent) console.log(...args);
  };

  // 1. Platform Settings
  await PlatformSettings.findOneAndUpdate(
    { key: 'GLOBAL' },
    {
      $setOnInsert: {
        key: 'GLOBAL',
        taxRatePercent: 5,
        platformFee: 5,
        defaultDeliveryFee: 35,
        freeDeliveryThreshold: 499,
        defaultCommissionRate: 15,
        deliveryPartnerBasePayout: 40,
        supportEmail: 'support@foodweb.app',
        supportPhone: '+91 1800-000-FOOD',
      },
    },
    { upsert: true, new: true }
  );

  // 2. Admin User (seeded securely via env; production requires explicit SEED_ADMIN_PASSWORD)
  const adminEmail = process.env.SEED_ADMIN_EMAIL || 'admin@foodweb.app';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || (
    process.env.NODE_ENV === 'production' ? '' : 'Admin@FoodWeb2026!'
  );
  if (process.env.NODE_ENV === 'production' && !adminPassword) {
    throw new Error('SEED_ADMIN_PASSWORD must be explicitly set when seeding in production.');
  }
  let admin = await User.findOne({ email: adminEmail });
  if (!admin) {
    admin = await User.create({
      name: process.env.SEED_ADMIN_NAME || 'FoodWeb Admin',
      email: adminEmail,
      phone: process.env.SEED_ADMIN_PHONE || '+919999999999',
      password: adminPassword,
      role: ROLES.ADMIN,
      isEmailVerified: true,
    });
    log('Seeded Admin account:', adminEmail);
  }

  // 3. Demo Customer
  let customer = await User.findOne({ email: 'customer@foodweb.app' });
  if (!customer) {
    customer = await User.create({
      name: 'Aarav Sharma',
      email: 'customer@foodweb.app',
      phone: '+919876543210',
      password: 'Customer@123',
      role: ROLES.CUSTOMER,
      isEmailVerified: true,
    });

    await Address.create({
      userId: customer._id,
      label: 'Home',
      recipientName: 'Aarav Sharma',
      phone: '+919876543210',
      addressLine: '42 Indiranagar 100 Feet Road, HAL 2nd Stage',
      landmark: 'Near Metro Station',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560038',
      coordinates: { lat: 12.9784, lng: 77.6408 },
      isDefault: true,
    });
    log('Seeded Demo Customer: customer@foodweb.app');
  }

  // 4. Demo Delivery Partner (Approved)
  let deliveryPartner = await User.findOne({ email: 'delivery@foodweb.app' });
  if (!deliveryPartner) {
    deliveryPartner = await User.create({
      name: 'Rohan Verma',
      email: 'delivery@foodweb.app',
      phone: '+919811122233',
      password: 'Delivery@123',
      role: ROLES.DELIVERY,
      isEmailVerified: true,
      deliveryProfile: {
        approvalStatus: APPROVAL_STATUS.APPROVED,
        isOnline: true,
        vehicleType: 'SCOOTER',
        vehicleNumber: 'KA-03-JW-4821',
        licenseNumber: 'KA0320220019283',
        currentLocation: { lat: 12.9716, lng: 77.5946, updatedAt: new Date() },
      },
    });
    log('Seeded Demo Delivery Partner: delivery@foodweb.app');
  }

  // 5. Demo Restaurant Partners & Approved Restaurants
  const restaurantSeeds = [
    {
      owner: {
        name: 'Vikram Kapoor',
        email: 'spicegarden@foodweb.app',
        phone: '+919822233344',
      },
      restaurant: {
        restaurantName: 'Spice Garden Kitchen',
        slug: 'spice-garden-kitchen',
        description:
          'Authentic North Indian curries, slow-cooked biryanis, and wood-fired tandoori classics prepared fresh to order.',
        logo: {
          url: 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?w=400&q=80',
          publicId: '',
        },
        banner: {
          url: 'https://images.unsplash.com/photo-1585937421612-70a008356fbe?w=1200&q=80',
          publicId: '',
        },
        cuisineTypes: ['North Indian', 'Biryani', 'Tandoor', 'Mughlai'],
        address: {
          addressLine: '18 Church Street, Shanthala Nagar',
          landmark: 'Opposite Blossom Book House',
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '560001',
        },
        location: { type: 'Point', coordinates: [77.6046, 12.9756] },
        averageRating: 4.6,
        totalReviews: 128,
        approvalStatus: APPROVAL_STATUS.APPROVED,
        isOpen: true,
        minimumOrder: 149,
        estimatedDeliveryTime: 28,
        priceForTwo: 550,
        promoTag: '20% OFF up to ₹120',
      },
      categories: [
        {
          name: 'Signature Biryanis',
          description: 'Slow-cooked dum biryanis served with raita and salan',
          items: [
            {
              name: 'Hyderabadi Chicken Dum Biryani',
              description: 'Aged basmati rice layered with saffron-marinated chicken and caramelized onions.',
              price: 329,
              foodType: FOOD_TYPE.NON_VEG,
              isBestseller: true,
              image: {
                url: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?w=600&q=80',
                publicId: '',
              },
              customizations: [
                {
                  groupName: 'Portion Size',
                  required: true,
                  maxSelections: 1,
                  options: [
                    { name: 'Regular (Serves 1)', priceDelta: 0 },
                    { name: 'Royal Jumbo (Serves 2)', priceDelta: 180 },
                  ],
                },
                {
                  groupName: 'Spice Level',
                  required: false,
                  maxSelections: 1,
                  options: [
                    { name: 'Mild', priceDelta: 0 },
                    { name: 'Medium Spicy', priceDelta: 0 },
                    { name: 'Extra Fiery', priceDelta: 0 },
                  ],
                },
              ],
              addOns: [
                { name: 'Extra Boiled Egg', price: 30, isVeg: false },
                { name: 'Burani Raita', price: 45, isVeg: true },
              ],
            },
            {
              name: 'Subz Paneer Dum Biryani',
              description: 'Chargrilled malai paneer cubes layered with fragrant basmati rice and mint.',
              price: 289,
              foodType: FOOD_TYPE.VEG,
              isBestseller: true,
              image: {
                url: 'https://images.unsplash.com/photo-1631515243349-e0cb75fb8d3a?w=600&q=80',
                publicId: '',
              },
              customizations: [
                {
                  groupName: 'Portion Size',
                  required: true,
                  maxSelections: 1,
                  options: [
                    { name: 'Regular', priceDelta: 0 },
                    { name: 'Family Pack', priceDelta: 170 },
                  ],
                },
              ],
              addOns: [{ name: 'Roasted Cashews', price: 40, isVeg: true }],
            },
          ],
        },
        {
          name: 'Tandoor & Curries',
          description: 'Rich gravies paired with artisanal Indian breads',
          items: [
            {
              name: 'Smoked Butter Chicken & Garlic Naan',
              description: 'Velvety tomato-fenugreek makhani gravy with charcoal-grilled chicken tikka.',
              price: 349,
              foodType: FOOD_TYPE.NON_VEG,
              isBestseller: true,
              image: {
                url: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?w=600&q=80',
                publicId: '',
              },
              addOns: [{ name: 'Extra Butter Garlic Naan', price: 65, isVeg: true }],
            },
            {
              name: 'Paneer Lababdar Bowl',
              description: 'Cottage cheese simmered in creamy cashew-tomato gravy with jeera rice.',
              price: 269,
              foodType: FOOD_TYPE.VEG,
              image: {
                url: 'https://images.unsplash.com/photo-1631452180519-c014fe946bc7?w=600&q=80',
                publicId: '',
              },
            },
          ],
        },
      ],
    },
    {
      owner: {
        name: 'Elena Rossi',
        email: 'bellaforno@foodweb.app',
        phone: '+919833344455',
      },
      restaurant: {
        restaurantName: 'Bella Forno Pizzeria',
        slug: 'bella-forno-pizzeria',
        description:
          'Neapolitan sourdough pizzas, hand-rolled pastas, and tiramisu baked in our stone-hearth oven.',
        logo: {
          url: 'https://images.unsplash.com/photo-1513104890138-7c749659a591?w=400&q=80',
          publicId: '',
        },
        banner: {
          url: 'https://images.unsplash.com/photo-1574071318508-1cdbab80d002?w=1200&q=80',
          publicId: '',
        },
        cuisineTypes: ['Italian', 'Pizza', 'Pasta', 'Desserts'],
        address: {
          addressLine: '77 Koramangala 4th Block, 80 Feet Road',
          landmark: 'Near Sony World Signal',
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '560034',
        },
        location: { type: 'Point', coordinates: [77.6245, 12.9352] },
        averageRating: 4.8,
        totalReviews: 214,
        approvalStatus: APPROVAL_STATUS.APPROVED,
        isOpen: true,
        minimumOrder: 199,
        estimatedDeliveryTime: 25,
        priceForTwo: 700,
        isPureVeg: false,
        promoTag: 'Free Delivery above ₹499',
      },
      categories: [
        {
          name: 'Sourdough Pizzas',
          description: '48-hour fermented dough baked at 450°C',
          items: [
            {
              name: 'Margherita Classica DOP',
              description: 'San Marzano tomato sauce, fior di latte mozzarella, fresh basil, and EVOO.',
              price: 399,
              foodType: FOOD_TYPE.VEG,
              isBestseller: true,
              image: {
                url: 'https://images.unsplash.com/photo-1604068549290-dea0e4a305ca?w=600&q=80',
                publicId: '',
              },
              customizations: [
                {
                  groupName: 'Crust Size',
                  required: true,
                  maxSelections: 1,
                  options: [
                    { name: '10" Personal', priceDelta: 0 },
                    { name: '13" Large', priceDelta: 160 },
                  ],
                },
              ],
              addOns: [
                { name: 'Burrata Cheese', price: 110, isVeg: true },
                { name: 'Roasted Garlic Dip', price: 45, isVeg: true },
              ],
            },
            {
              name: 'Pepperoni & Hot Honey',
              description: 'Crispy smoked chicken pepperoni, aged provolone, and chili-infused wildflower honey.',
              price: 489,
              foodType: FOOD_TYPE.NON_VEG,
              isBestseller: true,
              image: {
                url: 'https://images.unsplash.com/photo-1628840042765-356cda07504e?w=600&q=80',
                publicId: '',
              },
            },
          ],
        },
      ],
    },
    {
      owner: {
        name: 'Meera Nair',
        email: 'greenbowl@foodweb.app',
        phone: '+919844455566',
      },
      restaurant: {
        restaurantName: 'GreenBowl Pure Veg & Salads',
        slug: 'greenbowl-pure-veg',
        description:
          'Farm-fresh protein bowls, cold-pressed juices, and wholesome South & North Indian vegetarian plates.',
        logo: {
          url: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=400&q=80',
          publicId: '',
        },
        banner: {
          url: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=1200&q=80',
          publicId: '',
        },
        cuisineTypes: ['Healthy', 'Salads', 'South Indian', 'Beverages'],
        address: {
          addressLine: '12th Main Road, Indiranagar',
          landmark: 'Opposite Toit',
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '560038',
        },
        location: { type: 'Point', coordinates: [77.6412, 12.9788] },
        averageRating: 4.5,
        totalReviews: 94,
        approvalStatus: APPROVAL_STATUS.APPROVED,
        isOpen: true,
        isPureVeg: true,
        minimumOrder: 120,
        estimatedDeliveryTime: 22,
        priceForTwo: 450,
        promoTag: '100% Pure Veg',
      },
      categories: [
        {
          name: 'Wholesome Bowls',
          description: 'Balanced high-protein vegetarian bowls',
          items: [
            {
              name: 'Mediterranean Falafel & Quinoa Bowl',
              description: 'Herb-crusted falafel, tri-color quinoa, roasted hummus, pickled beets, tahini.',
              price: 279,
              foodType: FOOD_TYPE.VEGAN,
              isBestseller: true,
              image: {
                url: 'https://images.unsplash.com/photo-1540420773420-3366772f4999?w=600&q=80',
                publicId: '',
              },
              addOns: [{ name: 'Avocado Slices', price: 75, isVeg: true }],
            },
            {
              name: 'Ghee Roast Paneer & Millet Khichdi',
              description: 'Comforting foxtail millet khichdi topped with fiery Kundapur ghee-roast paneer.',
              price: 249,
              foodType: FOOD_TYPE.VEG,
              image: {
                url: 'https://images.unsplash.com/photo-1546069901-d5bfd2cbfb1f?w=600&q=80',
                publicId: '',
              },
            },
          ],
        },
      ],
    },
  ];

  for (const seed of restaurantSeeds) {
    let owner = await User.findOne({ email: seed.owner.email });
    if (!owner) {
      owner = await User.create({
        ...seed.owner,
        password: 'Restaurant@123',
        role: ROLES.RESTAURANT,
        isEmailVerified: true,
      });
    }

    let restaurant = await Restaurant.findOne({ slug: seed.restaurant.slug });
    if (!restaurant) {
      restaurant = await Restaurant.create({
        ...seed.restaurant,
        ownerId: owner._id,
      });

      for (let i = 0; i < seed.categories.length; i++) {
        const catSeed = seed.categories[i];
        const category = await Category.create({
          restaurantId: restaurant._id,
          name: catSeed.name,
          description: catSeed.description,
          displayOrder: i + 1,
        });

        for (const itemSeed of catSeed.items) {
          await MenuItem.create({
            restaurantId: restaurant._id,
            categoryId: category._id,
            ...itemSeed,
          });
        }
      }
      log(`Seeded Restaurant: ${restaurant.restaurantName}`);
    }
  }

  // 6. Demo Coupons
  const coupons = [
    {
      code: 'WELCOME50',
      description: 'Flat ₹50 off on your order above ₹199',
      discountType: 'FLAT',
      discountValue: 50,
      minimumOrderAmount: 199,
      validUntil: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000),
      isActive: true,
      createdBy: admin._id,
    },
    {
      code: 'FOODWEB20',
      description: '20% off up to ₹150 on orders above ₹299',
      discountType: 'PERCENTAGE',
      discountValue: 20,
      minimumOrderAmount: 299,
      maximumDiscount: 150,
      validUntil: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000),
      isActive: true,
      createdBy: admin._id,
    },
  ];

  for (const c of coupons) {
    await Coupon.findOneAndUpdate({ code: c.code }, { $setOnInsert: c }, { upsert: true });
  }

  log('FoodWeb development seed complete.');
}

// Execute when invoked directly via CLI
if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  connectDB()
    .then(() => runSeed())
    .then(() => disconnectDB())
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
