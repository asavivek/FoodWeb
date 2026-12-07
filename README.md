# FoodWeb — Full-Stack Online Food Ordering & Delivery Platform

FoodWeb is a production-ready, multi-role commercial food ordering and delivery platform built as a full-stack monorepo (`client` + `server`). It connects **Customers**, **Restaurant Partners**, **Delivery Partners**, and **Administrators** with real-time order tracking, Razorpay + Cash on Delivery payments, Cloudinary media management, and MongoDB Atlas persistence.

---

## Architecture & Tech Stack

- **Frontend (`client/`)**: React 18, Vite, Tailwind CSS, React Router DOM, Axios (with automatic refresh token rotation), TanStack Query, Zustand, React Hook Form + Zod, Framer Motion, Recharts, Lucide React, Socket.IO Client.
- **Backend (`server/`)**: Node.js, Express.js, Mongoose ODM (MongoDB Atlas), Socket.IO, JWT (HTTP-only cookies + Bearer), bcryptjs, Zod validation, Helmet, Express Rate Limit, Cookie Parser, CORS, Multer + Cloudinary, Razorpay SDK, Nodemailer.
- **Testing**: Vitest, Supertest, MongoDB Memory Server, React Testing Library.

---

## Project Structure

```text
FoodWeb/
├── client/                     # React + Vite frontend
│   ├── src/
│   │   ├── components/         # Reusable UI, modals, maps, notification bell
│   │   ├── hooks/              # Socket.IO connection hook
│   │   ├── layouts/            # Public, Customer, Restaurant, Delivery, Admin layouts
│   │   ├── pages/              # Public, Auth, Customer, Restaurant, Delivery, Admin pages
│   │   ├── routes/             # ProtectedRoute & GuestOnlyRoute RBAC guards
│   │   ├── services/           # Axios client & API error normalization
│   │   └── store/              # Zustand authStore & persistent cartStore
│   ├── vercel.json             # SPA route rewrites for Vercel
│   └── package.json
├── server/                     # Express + Mongoose + Socket.IO backend
│   ├── src/
│   │   ├── config/             # Environment & MongoDB connection
│   │   ├── controllers/        # Auth, User, Restaurant, Menu, Cart, Order, Delivery, Payment, Review, Support, Admin
│   │   ├── middleware/         # authenticateUser, authorizeRoles, validateRequest, rateLimiter, upload, errorHandler
│   │   ├── models/             # 18 Mongoose schemas with indexes
│   │   ├── routes/             # Versioned /api/v1/ REST routes
│   │   ├── services/           # Pricing engine, Razorpay, Cloudinary, Email, Notifications, Activity Logs
│   │   ├── sockets/            # Authenticated Socket.IO rooms & event emitters
│   │   ├── utils/              # Constants, JWT helpers, ApiError, seed script
│   │   ├── app.js              # Express app configuration
│   │   └── server.js           # HTTP + Socket.IO entrypoint
│   ├── tests/                  # Automated API & lifecycle test suites
│   └── package.json
├── docs/
│   ├── API_DOCUMENTATION.md    # REST API, Socket.IO & DB reference
│   └── postman_collection.json # Importable Postman v2.1 collection
├── .env.example                # Complete environment variable template
├── render.yaml                 # Render backend deployment blueprint
└── package.json                # Root workspace scripts
```

---

## Local Development Setup

### 1. Prerequisites
- Node.js `>= 20`
- MongoDB Atlas URI (or local MongoDB server)

### 2. Install Dependencies
```bash
npm install
```

### 3. Configure Environment Variables
Copy `.env.example` to `server/.env` and `client/.env` (never commit real `.env` files):

```bash
cp .env.example server/.env
```

In `server/.env`, set at minimum:
- `MONGODB_URI`
- `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `COOKIE_SECRET`
- `CLIENT_URL=http://localhost:5173`

In `client/.env`, set:
- `VITE_API_BASE_URL=http://localhost:5000/api/v1`
- `VITE_SOCKET_URL=http://localhost:5000`
- `VITE_RAZORPAY_KEY_ID` (public key ID only)
- `VITE_GOOGLE_MAPS_API_KEY` (optional)

### 4. Seed Development Data & Admin Account
```bash
npm run seed
```
This creates:
- **Admin**: `SEED_ADMIN_EMAIL` (default `admin@foodweb.app`) / `SEED_ADMIN_PASSWORD` (default `Admin@FoodWeb2026!`)
- **Customer**: `customer@foodweb.app` / `Customer@123`
- **Delivery Partner (Approved)**: `delivery@foodweb.app` / `Delivery@123`
- **Restaurants (Approved)** with sample categories & menu items: `spicegarden@foodweb.app`, `bellaforno@foodweb.app`, `greenbowl@foodweb.app` (password `Restaurant@123`)
- **Coupons**: `WELCOME50`, `FOODWEB20`

### 5. Run Development Servers
```bash
npm run dev
```
- Frontend: `http://localhost:5173`
- Backend API: `http://localhost:5000/api/v1/health`

---

## Running Automated Tests

```bash
# Run all server and client tests
npm test

# Run individually
npm run test:server
npm run test:client
```

---

## External Service Activation Checklist

| Service | Required Env Vars | Purpose |
| --- | --- | --- |
| **MongoDB Atlas** | `MONGODB_URI` | Primary production database |
| **Razorpay** | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `VITE_RAZORPAY_KEY_ID` | Online UPI/Card/NetBanking checkout, signature verification, webhooks & refunds |
| **Cloudinary** | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Image upload & optimization for logos, banners, dishes, avatars & tickets |
| **Nodemailer SMTP** | `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_FROM` | Email verification, password reset & order notifications |
| **Google Maps** | `VITE_GOOGLE_MAPS_API_KEY`, `GOOGLE_MAPS_API_KEY` | Interactive delivery tracking map |

---

## Production Deployment

### Database (MongoDB Atlas)
1. Create a cluster in MongoDB Atlas.
2. Allow Render outbound IPs in **Network Access**.
3. Copy the SRV connection string into Render's `MONGODB_URI` secret.

### Backend (Render)
1. Connect your GitHub repository to Render using `render.yaml` (or create a Web Service with Root Directory `server`, Build Command `npm install`, Start Command `npm start`, Health Check `/api/v1/health`).
2. Set `NODE_ENV=production` and `CLIENT_URL=https://<your-vercel-domain>`.
3. Configure all secrets (`MONGODB_URI`, JWT secrets, Razorpay, Cloudinary, SMTP).
4. In Razorpay Dashboard, configure a webhook pointing to `https://<your-render-domain>/api/v1/payments/webhook` for `payment.captured` and `payment.failed` events using `RAZORPAY_WEBHOOK_SECRET`.

### Frontend (Vercel)
1. Import the repository into Vercel with Root Directory `client`.
2. Build Command: `npm run build`, Output Directory: `dist`.
3. `client/vercel.json` handles SPA rewrites to `index.html`.
4. Set `VITE_API_BASE_URL=https://<your-render-domain>/api/v1`, `VITE_SOCKET_URL=https://<your-render-domain>`, `VITE_RAZORPAY_KEY_ID`, and `VITE_GOOGLE_MAPS_API_KEY`.
