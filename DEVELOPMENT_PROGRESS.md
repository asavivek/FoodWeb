# FoodWeb — Development Progress Tracker

## External Services & Missing Credentials Checklist

The following external service integrations are fully implemented in code and require client-provided credentials in `server/.env` and `client/.env` for live activation:

- [ ] `MONGODB_URI`: MongoDB Atlas connection string (for automated tests, `mongodb-memory-server` is used as a real MongoDB engine).
- [ ] `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`: Cloudinary media uploads.
- [ ] `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `VITE_RAZORPAY_KEY_ID`: Razorpay online payments & webhook signature verification.
- [ ] `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_FROM`: Nodemailer SMTP transactional emails (verification, password reset, order updates).
- [ ] `GOOGLE_MAPS_API_KEY`, `VITE_GOOGLE_MAPS_API_KEY`: Google Maps live delivery tracking & geocoding.

---

## Phase 1: Project Setup & Authentication

| Feature | Status | Notes |
| --- | --- | --- |
| Monorepo initialization (`client`, `server`, `docs`) | COMPLETED | Root workspaces, scripts & `.env.example` |
| React + Vite + Tailwind CSS setup | COMPLETED | Design tokens & custom components |
| Express + Security middleware (Helmet, CORS, Rate Limit) | COMPLETED | Cookie parser + rawBody webhook support |
| MongoDB & Mongoose schemas (All 18 models) | COMPLETED | Indexes, timestamps & snapshots |
| Auth (Register, Login, Refresh, Logout, Verify Email, Forgot/Reset Password) | TESTED | Verified in `server/tests/auth.test.js` |
| RBAC middleware (`authenticateUser`, `authorizeRoles`, `validateRequest`, `errorHandler`) | TESTED | Backend & frontend guards verified |
| Role-based Dashboard Layouts (Customer, Restaurant, Delivery, Admin) | COMPLETED | Distinct responsive layouts |
| Seed script (Admin + sample dev data) | COMPLETED | `server/src/utils/seed.js` |

## Phase 2: Restaurants, Menus & Ordering

| Feature | Status | Notes |
| --- | --- | --- |
| Restaurant Registration & Approval Workflow | TESTED | Verified in `server/tests/phase2.test.js` |
| Menu Categories & Menu Items CRUD + Customizations | TESTED | Customizations, add-ons & availability toggle |
| Cloudinary Upload Integration | COMPLETED | `uploadController` + `cloudinaryService` |
| Customer Discovery, Search & Multi-Facet Filters | TESTED | Cuisine, veg, rating, price, ETA, sort, pagination |
| Persistent Cart (DB for auth, localStorage for guest, single-restaurant rule) | TESTED | Conflict modal & backend 409 check |
| Coupon Validation & Server-Side Pricing Engine | TESTED | `pricingService.js` |
| Customer Profile, Addresses & Favourites | TESTED | Default address atomicity |

## Phase 3: Checkout, Payments & Real-Time

| Feature | Status | Notes |
| --- | --- | --- |
| Checkout & Order Creation (COD + Razorpay) | TESTED | Immutable item snapshots |
| Razorpay Signature & Webhook Verification | TESTED | HMAC-SHA256 verified in `phase3.test.js` |
| Strict Order Lifecycle & Transition Validation | TESTED | Backend rejects unauthorized/invalid transitions |
| Socket.IO Authenticated Rooms & Real-Time Events | COMPLETED | `server/src/sockets/index.js` + `useSocket.js` |
| Delivery Partner Assignments & Location Tracking | TESTED | Single active assignment lock + GPS sharing |
| Persistent Notifications & Email Alerts | COMPLETED | `NotificationBell` + `notificationService` |

## Phase 4: Admin, Testing & Deployment

| Feature | Status | Notes |
| --- | --- | --- |
| Admin Overview, Analytics (Recharts + Aggregations), Export | TESTED | MongoDB aggregations + CSV export |
| User, Restaurant, Delivery, Order, Payment, Refund, Coupon, Review Management | TESTED | `server/tests/phase4.test.js` |
| Support Ticket System & Activity Logs | TESTED | Customer tickets + admin replies + audit log |
| Backend, Frontend & Build Verification | TESTED | Vitest + Supertest + RTL + Vite build |
| Vercel, Render & Documentation Handover | COMPLETED | `vercel.json`, `render.yaml`, `README.md`, `API_DOCUMENTATION.md`, Postman |
