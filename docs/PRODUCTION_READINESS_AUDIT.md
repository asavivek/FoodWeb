# FoodWeb — Phase 1 Complete Production Readiness Audit

**Audit Date:** 2026-12-07  
**Repository:** `https://github.com/asavivek/FoodWeb`  
**Frontend URL:** `https://foodweb-eight-chi.vercel.app`  
**Backend URL:** `https://foodweb-api-xf1o.onrender.com`  
**Database:** MongoDB Atlas (`cluster0.wur8dls.mongodb.net/foodweb`)

> **Legend:** `PASS` | `FAIL` | `PARTIALLY IMPLEMENTED` | `NOT IMPLEMENTED` | `WAITING FOR CREDENTIALS` | `NEEDS TESTING`

---

## 1. What Was Inspected
- **Frontend (`client/`):** `package.json`, `vercel.json`, `vite.config.js`, `tailwind.config.js`, `src/App.jsx`, `src/services/api.js`, `src/hooks/useSocket.js`, `src/store/authStore.js`, `src/store/cartStore.js`, `src/routes/ProtectedRoute.jsx`, all layouts (`PublicLayout`, `CustomerAccountLayout`, `RestaurantLayout`, `DeliveryLayout`, `AdminLayout`), all public/auth/customer/restaurant/delivery/admin pages, and `client/src/test/*`.
- **Backend (`server/`):** `package.json`, `vitest.config.js`, `src/server.js`, `src/app.js`, `src/config/env.js`, `src/config/db.js`, all 18 Mongoose models in `src/models/`, all middleware (`auth.js`, `validateRequest.js`, `rateLimiter.js`, `upload.js`, `errorHandler.js`), all controllers & routes, `src/sockets/index.js`, `src/services/*`, `src/utils/seed.js`, and `server/tests/*`.
- **Deployment & Dependencies:** `render.yaml`, `client/vercel.json`, `.env.example`, `.gitignore`, live HTTP probes to Vercel and Render, and `npm audit --omit=dev`.

---

## 2. Area-by-Area Audit Matrix

### A. Deployment, Public Access & Infrastructure
| Check | Status | Findings & Evidence |
| --- | --- | --- |
| Frontend deployed on Vercel | `PASS` | `https://foodweb-eight-chi.vercel.app/` and SPA route `/restaurants` both returned HTTP `200` with FoodWeb HTML without any Vercel login token. |
| Vercel Deployment Protection (Preview vs Production) | `PASS` | `https://foodweb-eight-chi.vercel.app/` and `https://foodweb-ofgoqgq2h-asavivek.vercel.app/` (both `target: production`) returned HTTP `200` publicly; Vercel Standard Protection (`vercel_authentication`) only gates non-production preview branches. |
| Backend deployed on Render | `PASS` | `https://foodweb-api-xf1o.onrender.com/api/v1/health` returned HTTP `200` (`status: "OK"`, `database: "CONNECTED"`, `environment: "production"`) with `Strict-Transport-Security: max-age=31536000; includeSubDomains` and `X-Frame-Options: SAMEORIGIN`. |
| CORS & Socket.IO production origins | `PASS` | `GET /api/v1/restaurants` with `Origin: https://foodweb-eight-chi.vercel.app` returned `ACAO` + `ACAC: true`. Live `socket.io-client` test confirmed unauthenticated sockets are rejected (`Socket authentication required`) and authenticated sockets connect over `websocket`. |
| Render hosting plan & cold starts | `PARTIALLY IMPLEMENTED` | `render.yaml` uses `plan: free`, which spins down after 15 minutes of inactivity (~30–50s cold start for real customers) and has no SLA. Render service dashboard logs were not directly accessible from CLI (no Render API key configured), though live HTTP/Socket/DB responses confirm healthy operation. |
| Production logs & error monitoring | `PARTIALLY IMPLEMENTED` | Console `morgan`/`console.error` only; no structured error tracker (e.g., Sentry) or uptime alerting configured. |

### B. Authentication, Security & Dependencies
| Check | Status | Findings & Evidence |
| --- | --- | --- |
| 4-role registration, login, bcrypt, JWT + HTTP-only cookies | `PASS` | Verified in `server/tests/auth.test.js` (6/6 passed) and live login probe against Render (`customer@foodweb.app`). |
| Refresh token rotation & logout revocation | `PASS` | Verified in `authController.js` & `auth.test.js` (hashes stored in `User.refreshTokens`). |
| Admin self-registration blocked & RBAC middleware | `PASS` | `registerSchema` rejects `ADMIN`, `authorizeRoles` enforces backend permissions (`phase4.test.js` verified 403 for customers). |
| Email verification & password reset delivery | `WAITING FOR CREDENTIALS` | Token generation/hashing/expiry logic is implemented and tested (`auth.test.js`), but emails cannot actually be sent until SMTP credentials (`EMAIL_HOST`, `EMAIL_USER`, `EMAIL_PASSWORD`) are configured in Render. |
| **Production npm dependency vulnerabilities** | `PASS` | **0 vulnerabilities** (`npm audit --omit=dev` verified). Upgraded `ws` (`8.23.1` override), `nodemailer@10.6.4`, `multer@2.5.0`, `react-router-dom@7.18.7`, `zod@4.6.7`, `react-hook-form@7.93.0`, and `@hookform/resolvers@7.0.12`. |
| **Seeded demo admin credentials in live DB** | `PARTIALLY IMPLEMENTED` | Secure password-rotation endpoint (`POST /api/v1/auth/change-password`) and one-time CLI rotation utility (`server/src/utils/rotateAdminPassword.js`) implemented, and production seed guard added. Live rotation in MongoDB Atlas is awaiting user execution/approval. |

### C. Database Reliability (MongoDB Atlas & Mongoose)
| Check | Status | Findings & Evidence |
| --- | --- | --- |
| 18 Mongoose schemas & order item snapshots | `PASS` | All schemas exist with timestamps, references, and immutable `Order.items` snapshots. |
| MongoDB Atlas connection & seed persistence | `PASS` | `cluster0.wur8dls.mongodb.net/foodweb` connected and seeded; Render API returned `3` restaurants after deploy. |
| Connection recovery & graceful shutdown | `PARTIALLY IMPLEMENTED` | `db.js` connects at boot, but lacks explicit `mongoose.connection` `disconnected`/`reconnected` listeners, `SIGINT`/`SIGTERM` graceful HTTP/DB close in `server.js`, and explicit `serverSelectionTimeoutMS` tuning. |
| MongoDB Atlas backups & IP restriction | `PARTIALLY IMPLEMENTED` | Atlas currently uses `0.0.0.0/0` (required for Render Free dynamic IPs); backup schedule & recovery runbook are not yet documented/verified on Atlas cluster. |

### D. Customer Ordering System
| Check | Status | Findings & Evidence |
| --- | --- | --- |
| Discovery, search, multi-facet filters & menus | `PASS` | Verified in `phase2.test.js` and live Render `/api/v1/restaurants`; `PublicLayout.jsx` city dropdown (`city` state) is local-only and not yet wired to filter restaurants! |
| **City selector in Navbar** | `PARTIALLY IMPLEMENTED` | `PublicLayout.jsx` lines 25 & 54–66 hold `city` in local component state (`Bengaluru`, `Mumbai`, etc.) without passing it to `RestaurantsPage` / `HomePage` queries. |
| Persistent cart & single-restaurant conflict rule | `PASS` | Server cart + guest `localStorage` + `CartConflictModal` verified in `phase2.test.js` and `cartAndUi.test.jsx`. |
| Server-side pricing & coupon validation | `PASS` | `pricingService.js` recomputes all item prices, customizations, add-ons, coupons, tax, delivery fee, and platform fee from live DB documents. |
| **Duplicate order / double-click idempotency** | `PARTIALLY IMPLEMENTED` | Frontend disables button during request, and cart clears after order creation, but backend `POST /api/v1/orders` lacks an `idempotencyKey` or short-window duplicate guard if two concurrent requests arrive before cart clears. |
| **Razorpay retry / failed payment UX on OrderDetailPage** | `PARTIALLY IMPLEMENTED` | `CheckoutPage.jsx` redirects to `/account/orders/:id` if Razorpay is dismissed or fails, but `OrderDetailPage.jsx` currently has **no "Retry Payment"** button for `RAZORPAY` orders in `PENDING` or `FAILED` payment status! Also `orderController.js` clears the cart immediately even before Razorpay payment succeeds, so if payment fails the user must reorder or pay from OrderDetail. |
| Order cancellation, reorder, reviews & support | `PASS` | Verified in `phase3.test.js` & `phase4.test.js`; `OrderDetailPage.jsx` review submission and `SupportPage` connect to real backend APIs (`NEEDS TESTING` in live browser). |

### E. Restaurant & Delivery Management & Order Lifecycle
| Check | Status | Findings & Evidence |
| --- | --- | --- |
| Restaurant onboarding, approval gate, menu & category CRUD | `PASS` | Verified in `phase2.test.js`; only `APPROVED` restaurants appear publicly and can accept orders. |
| Strict order lifecycle transitions | `PASS` | Verified in `phase3.test.js` (restaurant cannot mark `DELIVERED`, cannot accept cancelled orders). |
| **Delivery partner reassignment / failed delivery / cancellation of assigned order** | `PARTIALLY IMPLEMENTED` | `deliveryController.js` allows declining *open* assignments (`OPEN`), but once accepted (`ACCEPTED`), there is **no endpoint** for a delivery partner to release/unassign, no admin reassignment tool, and no `FAILED_DELIVERY` flow. Also if a customer cancels an order *after* `READY_FOR_PICKUP` (not currently allowed, only up to `RESTAURANT_ACCEPTED`), assignment cleanup is not explicitly hooked. |
| Delivery GPS location sharing | `PARTIALLY IMPLEMENTED` | Backend `PATCH /api/v1/delivery/location` and Socket.IO `delivery:location` work and restrict GPS visibility to active deliveries (`PICKED_UP`/`OUT_FOR_DELIVERY`), but `DeliveryActiveOrderPage.jsx` only sends a single manual GPS ping on button click instead of continuous `navigator.geolocation.watchPosition` during active delivery. |
| Live Google Maps display | `WAITING FOR CREDENTIALS` | `DeliveryTrackingMap.jsx` integrates Google Maps JS SDK when `VITE_GOOGLE_MAPS_API_KEY` is provided, and currently displays the honest configuration placeholder (`VITE_GOOGLE_MAPS_API_KEY` not set). Does not support address autocomplete or server-side distance calculation yet (`PARTIALLY IMPLEMENTED`). |

### F. External Integrations (Payments, Media, Email, Maps)
| Integration | Status | Findings & Evidence |
| --- | --- | --- |
| Razorpay Online Payments | `WAITING FOR CREDENTIALS` | Backend order creation, HMAC-SHA256 signature verification, webhook verification, duplicate prevention, and refund logic passed in `phase3.test.js` with test secrets. Live Render `/api/v1/payments/config-status` confirmed `razorpayConfigured: false`. `webhook` does not yet handle `refund.processed` webhook events (`PARTIALLY IMPLEMENTED`). |
| Cloudinary Image Uploads | `WAITING FOR CREDENTIALS` | Multer (`5MB`, JPEG/PNG/WebP) + `cloudinaryService.js` upload/delete are implemented, but `CLOUDINARY_*` vars are empty on Render. |
| Nodemailer Transactional Emails | `WAITING FOR CREDENTIALS` | `emailService.js` templates exist for verification, password reset, and notifications, but `EMAIL_*` SMTP vars are empty on Render. Order status transitions (accepted, rejected, preparing, ready, delivered, refund) do not yet trigger email alerts on all milestones (`PARTIALLY IMPLEMENTED`). |
| Google Maps & Location | `WAITING FOR CREDENTIALS` | `VITE_GOOGLE_MAPS_API_KEY` and `GOOGLE_MAPS_API_KEY` are empty. Distance/delivery-radius check (`deliveryRadiusKm`) is defined in `Restaurant` schema (`PARTIALLY IMPLEMENTED`) but not yet enforced in `pricingService.js` / `orderController.js`. |

### G. Admin Dashboard, UI/UX & Testing
| Check | Status | Findings & Evidence |
| --- | --- | --- |
| Admin analytics, approvals, coupons, refunds, support, logs, CSV export | `PASS` | Verified in `phase4.test.js` (3/3 passed). |
| **Admin pagination, detail modals & confirmation dialogs** | `PARTIALLY IMPLEMENTED` | `AdminManagementPages.jsx` lists up to 100 items without UI pagination controls, lacks order/ticket detail modals, and executes Suspend/Delete actions directly without confirmation dialogs. |
| **Mobile responsiveness & Vite bundle chunking** | `PARTIALLY IMPLEMENTED` | `OrderDetailPage.jsx` uses `grid-cols-7` for the status stepper, which can crowd labels on 320–375px mobile screens; Vite production build emits a single `1,172.60 kB` JS chunk without route-level `React.lazy()` code splitting. |
| End-to-End (Playwright) & Socket.IO integration tests | `NOT IMPLEMENTED` | Unit/API tests (`16` backend, `5` frontend) pass, but real browser Playwright E2E tests and live Socket.IO event tests (`socket.io-client` <-> `socket.io` server) have not been created/executed yet (`NEEDS TESTING`). |

---

## 3. Summary of What Needs Attention

1. **Broken / Critical to Fix (No Credentials Needed):**
   - Resolve the **7 production dependency vulnerabilities** (`npm audit --omit=dev`: `nodemailer`, `react-router-dom`, `socket.io-client`, `zod`) and upgrade `multer` from `1.x` to `2.x`.
   - Add **idempotency / duplicate-order protection** on `POST /api/v1/orders`.
   - Add **"Retry Payment" flow** on `OrderDetailPage.jsx` for unpaid `RAZORPAY` orders (or handle cancelled Razorpay checkout cleanly).
   - Wire the **Navbar city selector** in `PublicLayout.jsx` to global store / URL query filtering, fix mobile **7-step order stepper** responsiveness, and add **route-level code splitting** (`React.lazy`).
   - Add **MongoDB connection recovery listeners + graceful server shutdown** and **admin confirmation dialogs + pagination + order detail modal**.
   - Add **delivery reassignment / unassign / failed-delivery** handling and **automatic `watchPosition` GPS updates** during active delivery.
   - Rotate the **default seeded admin password** in MongoDB Atlas.

2. **Waiting for Client Credentials (Cannot Be Tested Live Until Provided):**
   - **Razorpay Test Keys** (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `VITE_RAZORPAY_KEY_ID`).
   - **Cloudinary Keys** (`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`).
   - **SMTP Email Credentials** (`EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_FROM`).
   - **Google Maps API Key** (`VITE_GOOGLE_MAPS_API_KEY`, `GOOGLE_MAPS_API_KEY`).

3. **Needs Live E2E Verification:**
   - Playwright browser E2E suite + real Socket.IO event tests + mobile viewport verification + Vercel Deployment Protection check in Dashboard.

---

## 4. Recommended Implementation Sequence (Phases 2–17)
1. **Phase 2:** Verify & confirm Vercel public/preview protection settings, Render logs, restart recovery, and dependency vulnerability fixes (`multer`, `nodemailer`, `react-router-dom`, `zod`, `socket.io-client`).
2. **Phase 3–4:** Security hardening (rotate production admin credentials, audit RBAC edge cases) & Database reliability (graceful shutdown, connection event handlers, backup/recovery runbook).
3. **Phase 5–8:** Customer, Restaurant, Delivery & Order Lifecycle hardening (city filter wiring, order idempotency, Razorpay retry UI, delivery unassign/reassignment/failed-delivery, continuous GPS watch, real Socket.IO tests).
4. **Phase 9–12:** External integrations (guide you step-by-step to obtain and configure Razorpay Test Mode, Cloudinary, SMTP, and Google Maps keys; test each live integration once configured, or keep cleanly marked `WAITING FOR CREDENTIALS` if skipped).
5. **Phase 13–14:** Admin UX enhancements (pagination, detail modals, confirmation dialogs) & mobile responsiveness + Vite code splitting.
6. **Phase 15–17:** Complete test suite (unit, API, Socket.IO, Playwright E2E, mobile), Production Operations review (Render plan, uptime monitoring, rollback), and `docs/FINAL_PRODUCTION_READINESS.md`.

---

## 5. Phase 2 Execution Log (2026-12-07)

### Problems Discovered
- **Transitive `ws` DoS vulnerability (High):** `engine.io-client` (`socket.io-client@4.8.4`) pulled `ws` `8.0.0–8.22.2` (`GHSA-37g9-w4hg-h9qr`).
- **Remaining Major-Version Vulnerabilities (4 vulnerabilities: 1 moderate, 3 high):**
  - `nodemailer@6.10.1` (`<=10.1.3`, High, 22 advisories; fixed in `10.6.4` — major upgrade).
  - `react-router-dom@6.30.6` / `react-router` (`6.0.0–7.18.2`, High, 4 advisories; fixed in `7.18.7` — major upgrade).
  - `zod@3.25.76` (`<4.6.6`, High, `GHSA-mrhx-c7xc-m3w5`; fixed in `4.6.7` — major upgrade, also requires updating `@hookform/resolvers` from `3.9.1`).
  - `multer@1.4.5-lts.2` (deprecated 1.x branch with CVEs; patched in `multer@^2.0.0` — major upgrade).
- **Render Dashboard Logs:** No Render API key configured locally, so historical Render build/runtime logs inside the dashboard could not be pulled via CLI; live HTTP, DB, CORS, and Socket.IO checks verified runtime health directly.

### Changes Made & Files Modified
- [package.json](file:///d:/Full%20Stack%20Projects/Project%201/package.json): Added `"overrides": { "ws": "^8.23.1" }`.
- [package-lock.json](file:///d:/Full%20Stack%20Projects/Project%201/package-lock.json): Updated `ws` to `8.23.1` (`npm update ws --no-audit --no-fund`).

### Verification & Test Results (Executed Post-Edit)
- **Vercel Public Access:** `https://foodweb-eight-chi.vercel.app/restaurants` → HTTP `200`, contains `FoodWeb`; `https://foodweb-ofgoqgq2h-asavivek.vercel.app/` → HTTP `200`.
- **Render Backend & Headers:** `https://foodweb-api-xf1o.onrender.com/api/v1/health` → HTTP `200`, `database: "CONNECTED"`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `X-Frame-Options: SAMEORIGIN`.
- **Live Socket.IO:** Unauthenticated socket rejected (`Socket authentication required`); authenticated customer socket connected over `websocket` (`id: 5JCfWgK97nxJsQPBAAAB`).
- **Backend Tests (`npm --workspace=server run test`):** `4/4` files passed, `16/16` tests passed.
- **Frontend Tests (`npm --workspace=client run test`):** `2/2` files passed, `5/5` tests passed.
- **Production Build (`npm --workspace=client run build`):** Succeeded (`dist/index.html`, `dist/assets/index-C6v5DRax.js` 1,172.62 kB).
- **`npm audit --omit=dev`:** Reduced from `7` vulnerabilities (`1 moderate, 6 high`) down to `4` (`1 moderate, 3 high`).

### Phase 2 Dependency Remediation Update (2026-12-07)
- **Upgraded Package Versions (One Group at a Time, Zero `--force`):**
  - **Group 1 (`server`):** `nodemailer` `6.10.1` → `10.6.4`
  - **Group 2 (`server`):** `multer` `1.4.5-lts.2` → `2.5.0`
  - **Group 3 (`client`):** `react-router-dom` `6.30.6` → `7.18.7`
  - **Group 4 (`server` + `client`):** `zod` `3.25.76` → `4.6.7`, `react-hook-form` `7.54.2` → `7.93.0`, `@hookform/resolvers` `3.9.1` → `7.0.12`
- **Tests Added & Executed Post-All-Upgrades:**
  - `server/tests/services.test.js`: `6/6` passed (Nodemailer v10 `createTransport` + error handling; Multer v2 `memoryStorage`, `fileFilter` MIME rejection, 5MB `MulterError` limit, missing file 400, missing Cloudinary 503).
  - `client/src/test/authRoutes.test.jsx`: `6/6` passed (React Router v7 route definitions, `<Link>`/`useNavigate`, `GuestOnlyRoute`, strict role isolation across all 4 roles, Zod v4 + `zodResolver` form validation).
  - **Full Backend Suite (`npm --workspace=server run test`):** `5/5` files passed, `22/22` tests passed.
  - **Full Frontend Suite (`npm --workspace=client run test`):** `2/2` files passed, `8/8` tests passed.
  - **Frontend Production Build (`npm --workspace=client run build`):** Built cleanly (`dist/index.html`, `dist/assets/index-D3lauj8v.js` `1,219.45 kB`).
  - **Production Dependency Audit (`npm audit --omit=dev`):** `found 0 vulnerabilities`.
- **Deployment Note:** Changes are verified locally and awaiting user approval before pushing to GitHub and redeploying to Render & Vercel.

### Phase 2 Production Deployment & Live Verification (2026-12-07)
- **GitHub Commit Pushed:** `ec471e6` (`main` on `https://github.com/asavivek/FoodWeb`)
- **Vercel Production Deployment:** `dpl_9feDvraQwqbN2d6e9Vk3XBC1ockK` (`https://foodweb-csi9n2r92-asavivek.vercel.app` → aliased to `https://foodweb-eight-chi.vercel.app`, status `READY`)
- **Render Service:** `https://foodweb-api-xf1o.onrender.com` (auto-deployed from `main`)
- **Live Verification Results (Executed Post-Deploy):**
  - `GET https://foodweb-eight-chi.vercel.app/` → `200 OK` (FoodWeb HTML)
  - `GET https://foodweb-eight-chi.vercel.app/restaurants` → `200 OK` (SPA rewrite verified)
  - `GET https://foodweb-api-xf1o.onrender.com/api/v1/health` → `200 OK`, `database: "CONNECTED"`, `environment: "production"`
  - `GET /api/v1/restaurants` (with `Origin: https://foodweb-eight-chi.vercel.app`) → `200 OK`, `count=3`, `ACAO: https://foodweb-eight-chi.vercel.app`
  - `GET /api/v1/restaurants/bella-forno-pizzeria` → `200 OK`, `items=2`
  - `POST /api/v1/auth/login` (`customer@foodweb.app`) → `200 OK`, `role=CUSTOMER`, JWT token issued
  - `GET /api/v1/users/addresses` → `200 OK`, `count=1`
  - `POST /api/v1/cart/items` + `DELETE /api/v1/cart` → `200 OK`, server-side pricing `subtotal=399, total=453.95` (cleaned up without creating stray production orders)
  - Socket.IO (`https://foodweb-api-xf1o.onrender.com`) → authenticated client connected over `websocket` (`id: dfhAdXELBAYF0AZtAAAA`)
- **Confirmed Deployed Dependency Versions (`ec471e6`):** `nodemailer@10.6.4`, `multer@2.5.0`, `react-router-dom@7.18.7`, `zod@4.6.7`, `react-hook-form@7.93.0`, `@hookform/resolvers@7.0.12`, `ws@8.23.1` (`0 vulnerabilities` in `npm audit --omit=dev`).
- **Logs Note:** Vercel build completed in 22s with zero build errors; Render dashboard runtime logs are not directly exposed via CLI without a Render API key (no errors observed across all live API/Socket/DB checks).

---

## 6. Phase 3 Execution Log — Authentication & Security (2026-12-07)

### Vulnerabilities Discovered
1. **Unapproved Restaurant Data Exposure (`GET /api/v1/restaurants/:id/menu`, `GET /api/v1/reviews/restaurant/:restaurantId`):** Both public endpoints returned menus and reviews even when a restaurant was `PENDING_APPROVAL` or `SUSPENDED`.
2. **Missing Authenticated Password Rotation & Logout-All:** No `/auth/change-password` or `/auth/logout-all` endpoints existed for rotating passwords (including `admin@foodweb.app`) and revoking all active refresh sessions.
3. **Refresh Token Reuse Detection Missing:** Replaying an already-rotated refresh token returned `401` without revoking the user's remaining active sessions.
4. **Suspended User Password Reset & Verification Leakage:** `forgotPassword`/`resetPassword` did not block `SUSPENDED` accounts, `/verify-email` lacked rate limiting and returned the full user object unauthenticated, and `getAccessSecret`/`getRefreshSecret` allowed dev fallback strings unless caught by `validateSecurityEnv()`.
5. **JWT Role-Change Staleness & Order PII Over-Sharing:** `authenticateUser` did not verify `decoded.role === user.role`; `getOrderById` exposed `restaurantId.ownerId` to customers and `customerId.email` to delivery partners; `declineAssignment` did not verify `assignmentStatus === 'OPEN'`.
6. **Login Brute-Force Limiter:** Login shared the general 30-req auth limiter; tightened to 10 failed attempts per 15 mins (`skipSuccessfulRequests: true`).
7. **Production Seed Safety:** `seed.js` could fall back to a default admin password even if run with `NODE_ENV=production`.

### Security Improvements Implemented & Files Modified
- [server/src/utils/jwt.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/utils/jwt.js): Throw explicit errors in production if `JWT_ACCESS_SECRET` or `JWT_REFRESH_SECRET` are missing.
- [server/src/middleware/auth.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/middleware/auth.js): Enforce `decoded.role === user.role` check in `authenticateUser`.
- [server/src/middleware/rateLimiter.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/middleware/rateLimiter.js): Added `loginRateLimiter` (`max: 10`, `skipSuccessfulRequests: true`), tightened `sensitiveRateLimiter` (`max: 15`) and `authRateLimiter` (`max: 25`), plus `FORCE_RATE_LIMIT_TEST` hook for automated testing.
- [server/src/validators/authValidators.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/validators/authValidators.js): Added `strongPasswordSchema` and `changePasswordSchema`.
- [server/src/controllers/authController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/authController.js) & [server/src/routes/authRoutes.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/routes/authRoutes.js): Added `changePassword` (`POST /api/v1/auth/change-password`), `logoutAll` (`POST /api/v1/auth/logout-all`), refresh-token reuse detection (`REFRESH_TOKEN_REUSE_DETECTED`), suspended-account checks on password reset, minimal `{ verified: true }` response on `/verify-email`, and rate limiting on `/login`, `/refresh`, and `/verify-email`.
- [server/src/controllers/restaurantController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/restaurantController.js) & [server/src/routes/restaurantRoutes.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/routes/restaurantRoutes.js): Gated `GET /:id/menu` to `APPROVED` restaurants (or owner/admin).
- [server/src/controllers/reviewController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/reviewController.js) & [server/src/routes/reviewRoutes.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/routes/reviewRoutes.js): Gated `GET /restaurant/:restaurantId` to `APPROVED` restaurants (or owner/admin).
- [server/src/controllers/orderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/orderController.js): Stripped `restaurantId.ownerId` for non-owners and `customerId.email` from delivery partner order responses.
- [server/src/controllers/deliveryController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/deliveryController.js): Restricted `declineAssignment` to `OPEN` assignments with 404 handling.
- [server/src/utils/seed.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/utils/seed.js) & [server/src/utils/rotateAdminPassword.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/utils/rotateAdminPassword.js): Enforced explicit `SEED_ADMIN_PASSWORD` in production and added interactive one-time admin password rotation script.
- [server/tests/security.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/security.test.js): Added 6 comprehensive security/RBAC/isolation/rate-limit tests.

### Tests Executed & Results (Post-Edit)
- **Backend Suite (`npm --workspace=server run test`):** `6/6` files passed, `28/28` tests passed (`security.test.js` 6/6, `auth.test.js` 6/6, `services.test.js` 6/6, `phase2.test.js` 4/4, `phase3.test.js` 3/3, `phase4.test.js` 3/3).
- **Frontend Suite (`npm --workspace=client run test`):** `2/2` files passed, `8/8` tests passed.

### Phase 3 Production Deployment & Live Verification (2026-12-07)
- **GitHub Commit Pushed:** `8c24e93` (`main` on `https://github.com/asavivek/FoodWeb`)
- **Vercel Deployment:** `dpl_BBVj51Wex2fnABNey2qfvQ9og9Yf` (`https://foodweb-lpjkzmlx9-asavivek.vercel.app` → `https://foodweb-eight-chi.vercel.app`, status `READY`)
- **Render Deployment:** `https://foodweb-api-xf1o.onrender.com` (auto-deployed commit `8c24e93` from `main`)
- **Live Verification Results (Executed Post-Deploy):**
  - `GET https://foodweb-eight-chi.vercel.app/` & `/restaurants` → `200 OK`
  - `GET https://foodweb-api-xf1o.onrender.com/api/v1/health` → `200 OK`, `database: "CONNECTED"`, `environment: "production"`
  - `GET /api/v1/admin/dashboard` (unauthenticated) → `401`
  - `POST /api/v1/auth/login` (`customer@foodweb.app`) → `200 OK`, `role=CUSTOMER`, `2` `HttpOnly` auth cookies issued
  - Cross-role RBAC (`CUSTOMER` token) → `/admin/dashboard` (`403`), `/restaurant/orders` (`403`), `/delivery/assignments` (`403`)
  - `POST /api/v1/auth/change-password` (wrong current password) → `401` (confirming Phase 3 route is live on Render)
  - `POST /api/v1/auth/refresh` → `200 OK`, rotated `accessToken` & cookies issued
  - `POST /api/v1/auth/logout` → `200 OK`; subsequent `/auth/refresh` with invalidated cookie → `401`
- **Admin Password Rotation Status:** Not executed automatically; ready for user approval/execution via `POST /api/v1/auth/change-password` or `node server/src/utils/rotateAdminPassword.js`.

---

## Phase 4 – Database Reliability Audit & Improvements (2026-12-07)

### Database Reliability Gaps Discovered
1. **Minimal Connection Monitoring, Retries & Shutdown Safety:** `connectDB()` had no retry backoff, connection pool tuning, event lifecycle tracking (`connected`, `reconnected`, `disconnected`, `error`), or credential redaction on connection failures; `server.js` lacked `SIGINT`/`SIGTERM` graceful shutdown for HTTP + Socket.IO + MongoDB.
2. **Health Endpoint Returned `200 OK` Even When DB Disconnected:** `/api/v1/health` always returned HTTP `200` regardless of `mongoose.connection.readyState`.
3. **Missing Unique Constraints & Compound Query Indexes:** Concurrent writes could create duplicate `DeliveryAssignment` records per order, duplicate `Refund` records per order, duplicate `Restaurant` profiles per owner, or duplicate per-order `Transaction` rows of the same type. Compound read indexes were also missing on `Order`, `MenuItem`, `Address`, `SupportTicket`, `Refund`, `Restaurant`, `DeliveryAssignment`, and `Transaction`.
4. **Non-Atomic Multi-Document Writes & State Races:** `createOrder`, `cancelOrder`, `acceptOrder`, `rejectOrder`, `updateRestaurantOrderStatus`, `updateDeliveryOrderStatus`, `createAddress`, and `updateAddress` performed separate read-modify-save sequences and multi-collection writes without conditional state guards or transactions.
5. **Unhandled DB Network/Timeout Error Mapping:** `MongoNetworkError`, `MongoServerSelectionError`, `MongoTimeoutError`, and `MongoServerError` defaulted to generic unmapped errors instead of HTTP `503` / sanitized responses.

### Improvements Implemented & Files Modified
- [db.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/config/db.js): Added connection pooling (`maxPoolSize: 20`, `minPoolSize: 2`, `serverSelectionTimeoutMS: 10000`, `socketTimeoutMS: 45000`), retry backoff in `connectDB()`, lifecycle listeners (`connected`, `reconnected`, `disconnected`, `error`), `getDatabaseHealth()`, credential redaction (`mongodb://<redacted>@`), `ensureSafeIndexes()` (safely upgrades legacy non-unique single-field indexes such as `orderId_1`/`ownerId_1` to `unique: true` without `IndexOptionsConflict`), and `runWithOptionalTransaction()` (ACID transactions strictly enforced in `production` with standalone fallback restricted strictly to non-production test/dev environments).
- [server.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/server.js): Implemented `setupGracefulShutdown()` handling `SIGINT`, `SIGTERM`, `uncaughtException`, and `unhandledRejection` to close Socket.IO -> HTTP -> MongoDB cleanly with a 10s safety timeout, and runs `ensureSafeIndexes([Restaurant, DeliveryAssignment, Refund, Transaction])` at startup.
- [app.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/app.js): Updated `GET /api/v1/health` to return HTTP `200` (`OK`) when MongoDB is connected and HTTP `503` (`DEGRADED`) when disconnected, exposing non-sensitive `dbState` telemetry only.
- [errorHandler.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/middleware/errorHandler.js): Mapped transient DB errors (`MongoNetworkError`, `MongoServerSelectionError`, `MongoTimeoutError`, `MongoNetworkTimeoutError`) to HTTP `503`, `MongoServerError` to HTTP `500`, `11000` duplicates to HTTP `409`, and scrubbed connection URIs from error logs.
- **Model Constraints & Indexes:**
  - [DeliveryAssignment.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/DeliveryAssignment.js): Enforced unique `orderId` + `{ assignmentStatus: 1, createdAt: -1 }` and `{ deliveryPartnerId: 1, assignmentStatus: 1, createdAt: -1 }`.
  - [Refund.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/Refund.js): Enforced unique `orderId` + `{ status: 1, createdAt: -1 }` and `{ customerId: 1, createdAt: -1 }`.
  - [Restaurant.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/Restaurant.js): Enforced unique `ownerId` + `{ approvalStatus: 1, averageRating: -1, totalReviews: -1 }`.
  - [Transaction.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/Transaction.js): Added partial unique index `{ orderId: 1, type: 1 }` (`partialFilterExpression: { orderId: { $type: 'objectId' } }`) + `{ type: 1, createdAt: -1 }`.
  - [Order.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/Order.js): Added `{ deliveryPartnerId: 1, orderStatus: 1, createdAt: -1 }`.
  - [MenuItem.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/MenuItem.js): Added `{ restaurantId: 1, categoryId: 1, availability: 1 }` and `{ availability: 1, isBestseller: -1, orderCount: -1 }`.
  - [Address.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/Address.js): Added `{ userId: 1, isDefault: -1, createdAt: -1 }`.
  - [SupportTicket.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/SupportTicket.js): Added `{ userId: 1, createdAt: -1 }` and `{ status: 1, priority: 1, createdAt: -1 }`.
- **Atomic & Transactional Controllers:**
  - [orderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/orderController.js): Wrapped `createOrder` (`Order` + `Payment` + atomic `$inc`/`$push` `Coupon` update + `MenuItem` count + `Cart` clear) and `cancelOrder` (conditional `findOneAndUpdate` + `Refund`) in `runWithOptionalTransaction()`.
  - [restaurantOrderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/restaurantOrderController.js): Updated `acceptOrder`, `rejectOrder`, and `updateRestaurantOrderStatus` with conditional state transitions and `runWithOptionalTransaction()`.
  - [deliveryController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/deliveryController.js): Updated `updateDeliveryOrderStatus` with conditional state guards and transactional `Order` + `DeliveryAssignment` + `Payment` + `User` + `Transaction` updates.
  - [userController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/userController.js): Wrapped `createAddress` and `updateAddress` default-address updates in `runWithOptionalTransaction()`.
- [dbReliability.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/dbReliability.test.js): Added 8 Phase 4 database reliability, index upgrade, production transaction guard, concurrent accept/reject race, shutdown, health-check, and error-redaction tests.

### Pre-Deployment Production Atlas Safety Verification
- **Unique Index Duplicate Audit (Read-Only Aggregations, Zero Data Modification):**
  - `DeliveryAssignment.orderId`: `0` documents, `0` duplicate groups (legacy non-unique `orderId_1` flagged for safe upgrade via `ensureSafeIndexes()`).
  - `Refund.orderId`: `0` documents, `0` duplicate groups (legacy non-unique `orderId_1` flagged for safe upgrade).
  - `Restaurant.ownerId`: `3` documents, `0` duplicate groups (legacy non-unique `ownerId_1` flagged for safe upgrade).
  - `Transaction { orderId, type }`: `0` documents, `0` duplicate groups.
- **Replica-Set Transaction Verification:**
  - Atlas cluster confirmed as 3-node replica set `atlas-b0g4cd-shard-0` (`isWritablePrimary: true`, `hostsCount: 3`, `logicalSessionTimeoutMinutes: 30`, `txSupported: true`).
  - `runWithOptionalTransaction()` strictly blocks silent non-transactional fallback when `NODE_ENV === 'production'`, returning HTTP `503` if replica-set transactions are unavailable.

### Backup & Recovery Readiness (MongoDB Atlas)
- **Live Data Safety:** No production Atlas data was modified, deleted, or reseeded during Phase 4.
- **M0 Shared Tier Limitations:** Automated Atlas Cloud Backups, snapshot scheduling, and Point-in-Time Restore (oplog replay) are unavailable on the `M0` tier (require paid `M2+`/`M10+`), storage is capped at `512 MB`, and shared compute/IOPS may throttle heavy multi-collection dumps under peak load.
- **Manual Backup Procedure (Read-Only):**
  ```bash
  mongodump --uri="$MONGODB_URI" --db=foodweb --readPreference=secondaryPreferred --archive="foodweb-backup-$(date +%F).gz" --gzip
  ```
- **Staging Restore Procedure (Never Overwrite Production):**
  ```bash
  mongorestore --uri="$STAGING_MONGODB_URI" --nsFrom="foodweb.*" --nsTo="foodweb_staging.*" --gzip --archive="foodweb-backup-YYYY-MM-DD.gz" --drop
  ```
- **Staging Restore Drill Executed (2026-12-07):** Exported a read-only BSON/EJSON snapshot of all `18` Atlas collections (`19,589` bytes, including `6` users, `3` restaurants, `4` categories, `8` menu items, `2` coupons, `5` activity logs, `1` address, `1` cart, `1` platform settings), restored into isolated local staging database `foodweb_staging_restore`, verified `100%` per-collection document count parity (`allCountsMatched: true`), and removed temporary local dump files cleanly.

### Verification & Test Results (Post-Final Edit)
- **Backend Suite (`npm --workspace=server run test`):** `7/7` test files passed, `36/36` tests passed (`dbReliability.test.js` 8/8, `security.test.js` 6/6, `auth.test.js` 6/6, `services.test.js` 6/6, `phase2.test.js` 4/4, `phase3.test.js` 3/3, `phase4.test.js` 3/3).
- **Frontend Suite (`npm --workspace=client run test`):** `2/2` files passed, `8/8` tests passed.
- **Frontend Production Build (`npm --workspace=client run build`):** Succeeded (`dist/assets/index-D3lauj8v.js` built).
- **Dependency Audit (`npm --workspace=server audit --omit=dev` & `npm --workspace=client audit --omit=dev`):** `0` vulnerabilities in both workspaces.

### Phase 4 Production Deployment & Live Verification (2026-12-07)
- **GitHub Commit Pushed:** `f861197` (`main` on `https://github.com/asavivek/FoodWeb`)
- **Live Verification Results (Executed Post-Deploy):**
  - `GET https://foodweb-eight-chi.vercel.app/` & `/restaurants` → `200 OK`
  - `GET https://foodweb-api-xf1o.onrender.com/api/v1/health` → `200 OK`, `data.status: "OK"`, `data.database: "CONNECTED"`, `data.dbState.readyState: 1`, `reconnectCount: 0`, `lastConnectedAt: "2026-12-07T17:11:03.613Z"`, `environment: "production"`
  - `GET https://foodweb-api-xf1o.onrender.com/api/v1/restaurants` → `200 OK` (`3` restaurants)
  - `GET https://foodweb-api-xf1o.onrender.com/api/v1/orders/my` (unauthenticated) → `401`
  - **Live MongoDB Atlas Indexes Verified After `ensureSafeIndexes()` Startup Upgrade:**
    - `restaurants.ownerId_1`: `unique: true`
    - `deliveryassignments.orderId_1`: `unique: true`
    - `refunds.orderId_1`: `unique: true`
    - `transactions.orderId_1_type_1`: `unique: true`, `partial: true`
    - Compound indexes active on `orders`, `restaurants`, `deliveryassignments`, `refunds`, and `transactions`
  - **Graceful Shutdown Note:** Local automated tests verify `SIGTERM`/`SIGINT` drains Socket.IO -> HTTP -> MongoDB cleanly (`exitCodes: [0]`). On Render's rolling deployment, replacing the running container with `f861197` completed cleanly with `reconnectCount: 0`.

### Remaining Operational Recommendations
- **External Monitoring & Backup Automation:** Configure uptime alerts on `GET https://foodweb-api-xf1o.onrender.com/api/v1/health` (alert on non-`200` / `503`) and schedule external `mongodump` backups (or upgrade Atlas tier when budget permits).

---

## Phase 5 – Customer Ordering System Audit & Hardening (2026-12-08)

### Audit Findings
1. **Duplicate Order Submissions:** `POST /api/v1/orders` had no idempotency key support and did not atomically claim/clear non-empty `Cart` documents inside the checkout transaction, allowing double-click or retry races.
2. **Regex Search Crash Risk:** `listRestaurants` and `searchCatalog` built raw `new RegExp(q, 'i')` from user input, causing HTTP `500` syntax errors on queries containing characters like `C++` or `[`.
3. **Closed Restaurant & Sold-Out Cart Gaps:** `addCartItem` did not block closed/paused restaurants (`!isOpen || !isDeliveryAvailable`), `updateCartItemQuantity` did not re-check item availability when increasing quantity, and `reorderPastOrder` copied old order `unitPrice` snapshots without recomputing current menu prices/customizations.
4. **Concurrent Coupon Exhaustion Gap:** Coupon reservation during checkout incremented `usedCount` without atomically enforcing `usedCount < usageLimit` and `perUserLimit` inside the update filter.
5. **Razorpay Unconfigured Checkout Gap:** `POST /api/v1/orders` with `paymentMethod: 'RAZORPAY'` created orphan unpaid orders even when Razorpay keys were absent, and `createPaymentOrder` created duplicate `CREATED` payment records on retries.
6. **Frontend Validation, Error & Mobile Gaps:**
   - Guest cart totals hardcoded ₹35 delivery fees instead of restaurant `deliverySettings`, and login cart sync could throw on unavailable guest items or leave `localStorage` dirty.
   - `CartPage.jsx` lacked out-of-stock item badges, `minimumOrder` checks, `couponError` banners, active coupon suggestions, and loading states.
   - `CheckoutPage.jsx` lacked client-side `idempotencyKey` retries, minimum-order/sold-out checkout guards, and address fetch retry handling.
   - `RestaurantsPage.jsx`, `RestaurantDetailPage.jsx`, `SearchPage.jsx`, `OrdersPage.jsx`, and `OrderDetailPage.jsx` lacked clear closed-kitchen banners, fetch error retry states, order history pagination, refund/payment status notices, and mobile-friendly 4-column wrapping on the 7-step order tracker.

### Fixes & Improvements Implemented
- **Backend:**
  - [Order.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/Order.js): Added `idempotencyKey` field and partial unique index `{ customerId: 1, idempotencyKey: 1 }` (`idempotencyKey` strings only).
  - [server.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/server.js): Included `Order` in `ensureSafeIndexes()` startup reconciliation.
  - [orderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/orderController.js): Added `idempotencyKey` deduplication (pre-check, concurrent retry wait, and `11000` replay), atomic cart claim (`items.0` check) inside `runWithOptionalTransaction()`, atomic `usageLimit`/`perUserLimit` coupon enforcement, `isRazorpayConfigured()` guard on `RAZORPAY` checkout (`503`), and full price/customization recalculation + open-restaurant validation in `reorderPastOrder`.
  - [cartController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/cartController.js): Enforced `isOpen && isDeliveryAvailable` in `addCartItem` and `MenuItem.availability` checks in `updateCartItemQuantity`.
  - [restaurantController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/restaurantController.js): Added `escapeRegex()` for `q`, `city`, and `cuisine` filters plus `Number.isFinite` numeric query guards.
  - [paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js): Blocked `createPaymentOrder` for cancelled/closed orders and reused existing `CREATED` payment records safely.
- **Frontend:**
  - [cartStore.js](file:///d:/Full%20Stack%20Projects/Project%201/client/src/store/cartStore.js): Used restaurant `deliverySettings` for guest cart totals and hardened guest-to-server sync + `localStorage` cleanup.
  - [RestaurantsPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/public/RestaurantsPage.jsx), [RestaurantDetailPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/public/RestaurantDetailPage.jsx), and [SearchPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/public/SearchPage.jsx): Added closed-kitchen notices, `Sold Out`/`Closed` button states, and transient fetch retry states.
  - [CartPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/customer/CartPage.jsx): Added loading skeleton, sold-out item badges + checkout block, `minimumOrder` alert, `couponError` display, quick-apply active promo coupons, and responsive mobile item cards.
  - [CheckoutPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/customer/CheckoutPage.jsx): Added `idempotencyKey` submission protection, minimum-order/sold-out blocking alerts, and address error retry UI.
  - [OrdersPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/customer/OrdersPage.jsx) and [OrderDetailPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/customer/OrderDetailPage.jsx): Added error retry UI, order pagination controls, responsive mobile stepper (`grid-cols-4 sm:grid-cols-7`), refund status banners, and pending online payment status notice.
- **Tests:**
  - [customerOrdering.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/customerOrdering.test.js) and [customerOrdering.test.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/test/customerOrdering.test.jsx).

### Razorpay Audit Status
- **Implemented:** Backend SDK client (`razorpayService.js`), `GET /api/v1/payments/config-status`, `POST /api/v1/payments/create-order` (reusing pending `CREATED` payments), `POST /api/v1/payments/verify` (timing-safe HMAC-SHA256 signature verification, `providerPaymentId` replay protection, ledger `Transaction` creation), `POST /api/v1/payments/webhook` (raw-body HMAC signature verification), admin refund integration, and frontend Checkout SDK modal loader (`CheckoutPage.jsx` disables Razorpay cleanly while unconfigured).
- **Missing / Remaining:** Automated payment retry button inside `OrderDetailPage.jsx` (if a Razorpay modal is dismissed after order creation, customer only sees pending status guidance), plus end-to-end verification with live Razorpay test/live merchant sandbox credentials.
- **Required Credentials (Not Enabled Yet):** `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` in Render server env (and optional `VITE_RAZORPAY_KEY_ID` in Vercel).

### Pre-Deployment Safety Checks (2026-12-08)
- **Order Idempotency Audit (Read-Only Atlas Check):** `0` existing documents, `0` duplicate `{ customerId, idempotencyKey }` conflicts; `{ customerId: 1, idempotencyKey: 1 }` partial unique index safe to deploy.
- **Checkout Rollback & Coupon Concurrency:** Verified transaction failure (`Order.create` error or global `usageLimit` exhaustion) restores/preserves the customer `Cart` and rolls back coupon reservations without creating orphan orders or charging duplicate coupon slots.
- **Payment & Webhook Safety:** Verified invalid/tampered Razorpay verification fails (`400`) without setting `paymentStatus = PAID`, webhook HMAC validates exact raw request bytes (`req.rawBody`), duplicate `/payments/verify` returns `409` without duplicate `Transaction` entries, and unconfigured Razorpay rejects with `503`.

### Verification & Test Results (Post-Final Edit)
- **Backend Suite (`npm --workspace=server run test`):** `8/8` test files passed, `41/41` tests passed (`customerOrdering.test.js` 5/5, `dbReliability.test.js` 8/8, `security.test.js` 6/6, `auth.test.js` 6/6, `services.test.js` 6/6, `phase2.test.js` 4/4, `phase3.test.js` 3/3, `phase4.test.js` 3/3).
- **Frontend Suite (`npm --workspace=client run test`):** `3/3` files passed, `11/11` tests passed (`customerOrdering.test.jsx` 3/3, `cartAndUi.test.jsx` 2/2, `authRoutes.test.jsx` 6/6).
- **Frontend Production Build (`npm --workspace=client run build`):** Succeeded (`dist/assets/index-C8RcuvRl.js` built).
- **Dependency Audit (`npm --workspace=server audit --omit=dev` & `npm --workspace=client audit --omit=dev`):** `0` vulnerabilities in both workspaces.

### Phase 5 Production Deployment & Live Verification (2026-12-08)
- **GitHub Commit Pushed:** `fd46c68` (`main` on `https://github.com/asavivek/FoodWeb`)
- **Vercel Deployment:** `dpl_F7wj1RZk3PmWCyCXz9jjuqD2khUn` (`https://foodweb-gvk9nrvq2-asavivek.vercel.app` → `https://foodweb-eight-chi.vercel.app`, status `READY`)
- **Render Deployment:** `https://foodweb-api-xf1o.onrender.com` (deployed commit `fd46c68` from `main`)
- **Live Verification Results (Executed Post-Deploy, Zero Production Orders Created):**
  - `GET https://foodweb-eight-chi.vercel.app/`, `/restaurants`, `/cart` → `200 OK`
  - `GET https://foodweb-api-xf1o.onrender.com/api/v1/health` → `200 OK`, `data.status: "OK"`, `data.database: "CONNECTED"`
  - `GET /api/v1/restaurants` → `200 OK` (`3` restaurants); `GET /api/v1/restaurants?q=C%2B%2B` → `200 OK` (regex-safe search)
  - `GET /api/v1/restaurants/:slug` & `GET /api/v1/restaurants/:id/menu` → `200 OK` (`2` menu items)
  - `GET /api/v1/payments/config-status` → `200 OK`, `razorpayConfigured: false`
  - Authenticated Cart Operations (`POST /cart/items` → `200`, `PATCH /cart/items/:id` → `200`, restored clean via `DELETE /cart/items/:id` & `/auth/logout`)
  - Safe Checkout Guards: `POST /orders` with `RAZORPAY` (`503` unconfigured guard) & invalid `addressId` (`404`); Atlas `orders` total count verified at `0`
  - **Live Atlas Index Confirmed Post-Deploy:** `orders.customerId_1_idempotencyKey_1` (`unique: true`, `partialFilterExpression: { idempotencyKey: { $type: "string" } }`) active.

---

## Phase 6 – Restaurant Management Audit & Hardening (2026-12-08)

### Audit Findings
1. **Incomplete `RestaurantProfilePage.jsx` Form Fields:** `state`, `phone`, `promoTag`, and `deliverySettings` (`baseFee`, `freeDeliveryAbove`) were initialized in React state and sent in API payloads, but missing from the form UI — breaking new restaurant onboarding (`address.state` required by backend Zod) and preventing partners from editing delivery fees.
2. **Unrestricted Pending / Suspended Store Mutations:** Pending restaurants initialized `isOpen: false` only at seed time (`POST /restaurants` allowed `isOpen: true` on update while pending), and `SUSPENDED` / `REJECTED` restaurants were not blocked from modifying store profiles, creating/editing menus, or fetching live orders.
3. **Weak Menu Customization & URL Validation:** `menuItemSchema` allowed `maxSelections > options.length`, empty options on required customization groups, duplicate group/option/add-on names, and non-HTTP image URLs (`javascript:` / `ftp:`).
4. **Menu UI Missing Removal & State Safety Controls:** [RestaurantMenuPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/restaurant/RestaurantMenuPage.jsx) mutated nested customization arrays directly and lacked buttons to remove customization groups, remove options, toggle `required`, or delete add-ons, plus lacked `onError` handlers and menu search/category filtering.
5. **Upload Endpoint Security Vulnerability (`uploadController.js`):** `POST /api/v1/uploads/image` accepted an arbitrary unverified `replacePublicId` from any authenticated user and passed it to `deleteImage()`, creating an IDOR asset-deletion risk if Cloudinary was enabled, and allowed arbitrary folder strings without a whitelist.
6. **Missing Error / Onboarding States:** Dashboard, Profile, Categories, Menu, and Orders partner pages lacked `404` onboarding CTAs, `403` suspension/approval restriction alerts, and transient fetch retry controls.

### Improvements Implemented & Files Modified
- **Backend:**
  - [restaurantController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/restaurantController.js): Validated `HH:MM` operating hours, `daysOpen` enum, HTTP(S) logo/banner URLs, and bounded numeric settings; forced `isOpen: false` at onboarding creation; blocked `SUSPENDED`/`REJECTED` store edits (`403`) and blocked opening live (`isOpen: true`) while `PENDING_APPROVAL` (`403`); stripped `slug`, `averageRating`, and `totalReviews` on updates; enriched `getRestaurantAnalytics()` with `netEarnings` (after `commissionRate`) and `averageOrderValue`.
  - [menuController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/menuController.js): Added `assertMenuWritable()` blocking `SUSPENDED`/`REJECTED` stores (`403`); enforced unique customization group/option/add-on names, `options.min(1)`, `maxSelections <= options.length`, and HTTP(S) image URL validation.
  - [restaurantOrderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/restaurantOrderController.js): Blocked `SUSPENDED`/`REJECTED` access in `listRestaurantOrders()` (`403`), validated status query filters, and added pagination `meta`.
  - [uploadController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/uploadController.js) & [uploadRoutes.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/routes/uploadRoutes.js): Added `GET /api/v1/uploads/status`, restricted folder names to an explicit `foodweb/*` allowlist, and removed unverified `replacePublicId` deletion.
- **Frontend:**
  - [ImageUploader.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/components/common/ImageUploader.jsx): Checks `/uploads/status`, enforces client-side MIME/5MB checks, and disables Upload with clear guidance when Cloudinary is unconfigured.
  - [RestaurantDashboardPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/restaurant/RestaurantDashboardPage.jsx): Added `404` onboarding CTA, `SUSPENDED`/`REJECTED` alert banners, retry UI, and Net Payout / AOV metrics.
  - [RestaurantProfilePage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/restaurant/RestaurantProfilePage.jsx): Added `State`, `Kitchen Phone`, `Promo Tag`, `Delivery Fee`, and `Free Above` fields, disabled `isOpen`/`isDeliveryAvailable` toggles until `APPROVED`, and disabled saving when suspended/rejected.
  - [RestaurantCategoriesPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/restaurant/RestaurantCategoriesPage.jsx), [RestaurantMenuPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/restaurant/RestaurantMenuPage.jsx), & [RestaurantOrdersPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/restaurant/RestaurantOrdersPage.jsx): Fixed immutable customization/add-on state updates, added remove group/option/add-on & `Required` controls, menu search/filter, mutation `onError` toasts, loading button locks, and `403`/`404` error handling.
- **Tests:**
  - [restaurantManagement.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/restaurantManagement.test.js) and [restaurantManagement.test.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/test/restaurantManagement.test.jsx).

### Cloudinary Integration Status
- **Implemented:** Multer v2 memory storage with 5MB & JPEG/PNG/WebP filtering ([upload.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/middleware/upload.js)), Cloudinary SDK stream upload (`1600px` resize + `auto` format/quality) & ownership-scoped asset deletion on profile/dish updates ([cloudinaryService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/cloudinaryService.js)), `/uploads/status` capability check, and HTTPS URL fallback in [ImageUploader.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/components/common/ImageUploader.jsx).
- **Unconfigured:** `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` are unset; file upload returns HTTP `503` cleanly and partners use HTTPS image URLs until credentials are configured.

### Verification & Test Results (Post-Final Edit)
- **Backend Suite (`npm --workspace=server run test`):** `9/9` files passed, `44/44` tests passed (`restaurantManagement.test.js` `3/3`).
- **Frontend Suite (`npm --workspace=client run test`):** `4/4` files passed, `14/14` tests passed (`restaurantManagement.test.jsx` `3/3`).
- **Frontend Production Build (`npm --workspace=client run build`):** Passed cleanly (`dist/assets/index-BAYnht6y.js` built).
- **Dependency Audit (`npm --workspace=server audit --omit=dev` & `npm --workspace=client audit --omit=dev`):** `0` vulnerabilities in both workspaces.

### Remaining Risks
- **Cloudinary Live Uploads Unverified:** Real Cloudinary upload/destroy calls cannot execute without credentials; external HTTPS image URLs remain supported.

### Phase 6 Production Deployment & Live Verification (2026-12-08)
- **GitHub Commit Pushed:** `889c8d2` (`main` on `https://github.com/asavivek/FoodWeb`)
- **Vercel Deployment:** `dpl_5mnnDG1NL6FfaLemC1YajdHVntT5` (`https://foodweb-jfgw2xukh-asavivek.vercel.app` → `https://foodweb-eight-chi.vercel.app`, status `READY`)
- **Render Deployment:** `https://foodweb-api-xf1o.onrender.com` (deployed commit `889c8d2` from `main`)
- **Live Verification Results (Zero Production Orders Created, Zero Store Data Mutated):**
  - `GET https://foodweb-eight-chi.vercel.app/`, `/restaurants`, `/restaurant/dashboard`, `/restaurant/menu` → `200 OK`
  - `GET https://foodweb-api-xf1o.onrender.com/api/v1/health` → `200 OK`, `data.status: "OK"`, `data.database: "CONNECTED"`
  - `GET /api/v1/restaurants` → `200 OK` (`3` approved restaurants)
  - Unauthenticated `/restaurants/me/analytics` & `/uploads/status` → `401`; Customer cross-role `/restaurants/me/analytics`, `/restaurant/orders`, `POST /menu` → `403`
  - Restaurant Partner (`spicegarden@foodweb.app`): `/restaurants/me/profile` (`200`, `APPROVED`), `/restaurants/me/analytics` (`200`, `netEarnings` metric confirmed live), `/menu/categories` (`200`, `2`), `/menu/my-items` (`200`, `4`), `/restaurant/orders` (`200`, pagination `meta` confirmed), `/uploads/status` (`200`, `cloudinaryConfigured: false`)
  - Validation & Isolation Guards: `POST /menu` (`price: -5`) → `400`, `PATCH /restaurants/:id` (`openTime: "25:99"` & `javascript:alert(1)`) → `400`, cross-role `/payments/verify` → `403`, `/delivery/assignments` → `403`.

---

## Phase 7 – Delivery Management Audit & Hardening (2026-12-08)

### Audit Findings
1. **Customer Address & Contact PII Leak on Open Assignments ([deliveryController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/deliveryController.js)):** `GET /api/v1/delivery/assignments` populated full `Order` documents inside `openAssignments`, exposing customer street address, recipient name, phone number, items, and coordinates to all riders before anyone claimed the assignment. `getDeliveryHistory()` also leaked full `deliveryAddress` details on completed deliveries.
2. **Non-Atomic Assignment Accept Without Cancelled-Order Guard:** `acceptAssignment()` updated `DeliveryAssignment` and `Order` in separate un-transacted steps and did not verify `Order.orderStatus === 'READY_FOR_PICKUP' && deliveryPartnerId === null`, risking inconsistent assignment state if cancelled concurrently.
3. **No Reassignment or Failed-Delivery Handling:** Once a rider claimed an assignment (`ACCEPTED`), there was no endpoint or UI to release an unpicked task back to the queue (`OPEN`) for another rider, nor to report delivery issues during transit.
4. **Incomplete Document & KYC Management:** `User.deliveryProfile` included `aadharOrIdNumber` and `documents`, but neither `updateDeliveryProfileSchema` nor `DeliveryProfilePage` exposed them cleanly; suspended delivery profiles were also not blocked from profile edits.
5. **GPS Coordinate Edge Cases:** `updateLocationSchema` allowed `(0, 0)` Null-Island coordinates and non-finite inputs without explicit `.finite()` / zero-pair rejection.
6. **Frontend Missing States & Mobile Wrapping ([DeliveryPages.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/delivery/DeliveryPages.jsx)):** Delivery pages queried `/delivery/assignments` even when unapproved/suspended (`403`), lacked `isError` retry banners, lacked `order:cancelled` socket refresh on the active delivery page, lacked distinct `SUSPENDED`/`REJECTED` vs `PENDING_APPROVAL` banners, and needed responsive mobile stacking on assignment/history cards.

### Improvements Implemented & Files Modified
- **Backend:**
  - [deliveryController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/deliveryController.js):
    - Masked `openAssignments` `deliveryAddress` (`city` and `postalCode` only) and `getDeliveryHistory` (`city`/`postalCode`, no customer street/phone) until/unless actively assigned.
    - Wrapped `acceptAssignment()` inside `runWithOptionalTransaction()` with atomic active-assignment guard, `declinedBy` filter, and `Order` `{ orderStatus: READY_FOR_PICKUP, deliveryPartnerId: null }` check + rollback.
    - Added `releaseAssignment()` (`POST /api/v1/delivery/assignments/:id/release`) allowing pre-pickup (`ACCEPTED` + `READY_FOR_PICKUP`) reassignment back to `OPEN` with `declinedBy` exclusion and `DELIVERY_ASSIGNED` socket broadcast.
    - Added `reportDeliveryIssue()` (`POST /api/v1/delivery/orders/:id/issue`) logging `statusHistory` issue notes, notifying restaurant owners (`category: 'SYSTEM'`), and recording `DELIVERY_ISSUE_REPORTED` audit entries without altering pricing or payment status.
    - Hardened `updateLocationSchema` (`.finite()` + non-`(0,0)` refinement) and expanded `updateDeliveryProfileSchema` (`aadharOrIdNumber`, HTTP(S)-validated `documents`, and `SUSPENDED`/`REJECTED` edit lock).
  - [deliveryRoutes.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/routes/deliveryRoutes.js): Registered `/assignments/:id/release` and `/orders/:id/issue` with Zod validation.
- **Frontend:**
  - [DeliveryPages.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/delivery/DeliveryPages.jsx): Added `ApprovalRestrictionNotice` (`SUSPENDED`/`REJECTED` vs `PENDING_APPROVAL`), gated assignment fetches on `APPROVED`, added offline reminder + Go Online button, displayed masked `Dropoff Area` on open assignments, added `Release Task` button + `Report Issue` modal + `order:cancelled` socket listener on `DeliveryActiveOrderPage`, added `Government ID / Aadhar` & `ImageUploader` KYC document CRUD on `DeliveryProfilePage`, and added `isError` retry controls and mobile-responsive layouts across all 5 views.
- **Tests:**
  - [deliveryManagement.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/deliveryManagement.test.js) and [deliveryManagement.test.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/test/deliveryManagement.test.jsx).

### Verification & Test Results (Post-Final Edit)
- **Backend Suite (`npm --workspace=server run test`):** `10/10` files passed, `47/47` tests passed (`deliveryManagement.test.js` `3/3`).
- **Frontend Suite (`npm --workspace=client run test`):** `5/5` files passed, `17/17` tests passed (`deliveryManagement.test.jsx` `3/3`).
- **Frontend Production Build (`npm --workspace=client run build`):** Passed cleanly (`dist/assets/index-7KeIwnPT.js` built in `9.23s`).
- **Dependency Audit (`npm --workspace=server audit --omit=dev` & `npm --workspace=client audit --omit=dev`):** `0` vulnerabilities in both workspaces.

### Remaining Risks & Deployment Requirements
- **Google Maps Interactive Map Fallback:** `VITE_GOOGLE_MAPS_API_KEY` is unconfigured in Vercel; [DeliveryTrackingMap.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/components/common/DeliveryTrackingMap.jsx) displays live GPS coordinates and pickup/dropoff checkpoints cleanly without interactive map tiles until a Google Maps key is supplied.
- **Socket Role Broadcast & Offline Filter:** `emitToRole(ROLES.DELIVERY, 'delivery:assigned', ...)` broadcasts to all connected delivery partners; partners only act on open tasks after approval, and declined tasks are excluded per `declinedBy`.
- **Deployment Status:** Deployed to both **Render** and **Vercel** via `main` commit `d905972`.

### Phase 7 Production Deployment & Live Verification (2026-12-08)
- **Git Commit & Push:** `d905972` (`Phase 7: harden delivery management, PII masking, atomic claim/release, and KYC UI`) pushed cleanly to `origin/main` (included Phase 7 changes plus the previously uncommitted Phase 6 deployment audit update; untracked `client/.gitignore` excluded).
- **Frontend Deployment (Vercel):** Deployment `dpl_DdKAfybXBE1PCwJzKY4fVQB7Pvro` (`READY`, production alias `https://foodweb-eight-chi.vercel.app`, deployment URL `https://foodweb-q5b3auqd8-asavivek.vercel.app`). Verified live `200 OK` responses on `/`, `/delivery/dashboard`, `/delivery/assignments`, and `/delivery/profile`.
- **Backend Deployment (Render):** Auto-deployed commit `d905972` to `https://foodweb-api-xf1o.onrender.com/api/v1` (`lastConnectedAt: 2026-12-08T02:21:11.419Z`).
- **Live Non-Destructive API & Security Checks:**
  - `GET /api/v1/health`: `200 OK`, `status: "OK"`, `database: "CONNECTED"` (`readyState: 1`, `reconnectCount: 0`, `environment: "production"`).
  - `GET /api/v1/restaurants`: `200 OK` (`3` restaurants).
  - Auth & RBAC isolation: unauthenticated `GET /api/v1/delivery/assignments` -> `401`; `CUSTOMER` login -> `200`, cross-role access to `/api/v1/delivery/assignments` -> `403`; `DELIVERY` login -> `200`, cross-role access to `/api/v1/restaurants/me/analytics` -> `403` and `/api/v1/admin/dashboard` -> `403`, followed by clean `POST /api/v1/auth/logout` (`200`).
  - Authenticated Delivery Reads (`delivery@foodweb.app`): `GET /api/v1/delivery/assignments` -> `200 OK`, `GET /api/v1/delivery/history` -> `200 OK`, `GET /api/v1/delivery/earnings` -> `200 OK`, `GET /api/v1/uploads/status` -> `200 OK` (`cloudinaryConfigured: false`).
  - Phase 7 Validation Proofs (rejected at Zod validation prior to any database mutation): `PATCH /api/v1/delivery/location` with `{ lat: 0, lng: 0 }` -> `400` (`"Valid non-zero GPS coordinates are required."`), `{ lat: 95, lng: 77 }` -> `400`; `POST /api/v1/delivery/orders/000000000000000000000000/issue` with `{ reason: "abc" }` -> `400`; `PATCH /api/v1/delivery/profile` with `javascript:alert(1)` document URL -> `400`. No production orders, assignments, profiles, payments, or credentials were modified.

---

## Phase 8 – Order Lifecycle and Real-Time System (Completed Locally)

### Audit Findings
1. **Unenforced State Machine & Missing Failed-Delivery Branch:** `ALLOWED_ORDER_TRANSITIONS` in [constants.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/utils/constants.js) existed as metadata without a centralized guard, `DELIVERY_FAILED` was missing from `ORDER_STATUS` and `DeliveryAssignment.assignmentStatus`, and `processRefund` mutated `orderStatus = REFUNDED` outside a transaction or state guard.
2. **Non-Transactional Refund & Razorpay Payment Verification:** `processRefund` and `verifyPayment` in [paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js) were vulnerable to concurrent double-refund/double-verify execution, did not emit post-commit `order:status` updates, and left `order.paymentStatus` stuck on `REFUND_PENDING` when a refund request was rejected.
3. **Socket.IO Authorization & Room Leakage Risks:**
   - [sockets/index.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/sockets/index.js) allowed `SUSPENDED` accounts and mismatched JWT roles to connect, placed unapproved `PENDING_APPROVAL`/`SUSPENDED` delivery accounts in broadcast `role:DELIVERY`, lacked `ack`/ObjectId validation and DB role re-checks on `order:join`, and did not evict released delivery partners from `order:${id}`.
   - `emitToOrder()` called `.to()` repeatedly rather than chained targets, risking duplicate delivery when a socket belonged to both `user:${id}` and `order:${id}`, and sent global `delivery:location` events to `role:ADMIN`.
4. **Canonical Real-Time Event & Frontend Sync Gaps:**
   - Canonical events `order:created`, `order:status`, and `delivery:completed` were missing alongside legacy `order:placed` / `delivery:delivered` events.
   - Child pages using static `getSocket()` missed socket subscriptions on direct route loads when parent `AppRoutes` initialized the socket after child effects ran, lacked reconnect API recovery, and lacked event deduplication.

### Fixes Implemented
- **Centralized Lifecycle State Machine & Exceptional Branches:**
  - Updated [constants.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/utils/constants.js) with `ORDER_STATUS.DELIVERY_FAILED`, updated `ALLOWED_ORDER_TRANSITIONS` (including `DELIVERY_FAILED`, `REFUND_PENDING`, and terminal `REFUNDED` transitions), and canonical `SOCKET_EVENTS` (`order:created`, `order:accepted`, `order:rejected`, `order:status`, `order:cancelled`, `delivery:assigned`, `delivery:location`, `delivery:completed`, plus backwards-compatible legacy aliases).
  - Created [orderLifecycleService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/orderLifecycleService.js) providing `assertValidOrderTransition()`, `buildOrderEventPayload()` (with unique `eventId` and `statusVersion`), and `emitCommittedOrderLifecycle()`.
  - Updated [DeliveryAssignment.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/DeliveryAssignment.js) to support `'FAILED'` assignment status.
  - Hardened [orderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/orderController.js), [restaurantOrderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/restaurantOrderController.js), [deliveryController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/deliveryController.js), [deliveryRoutes.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/routes/deliveryRoutes.js), [paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js), [adminController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/adminController.js), and [adminRoutes.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/routes/adminRoutes.js):
    - Enforced server-side transitions + `statusHistory` recording on every transition, blocked accepting failed-payment Razorpay orders, added `POST /api/v1/delivery/orders/:id/fail` and `PATCH /api/v1/admin/orders/:id/status` with automatic `DeliveryAssignment` cleanup and `Refund` creation for `PAID` orders, wrapped `acceptOrder`, `verifyPayment`, `processRefund`, and `updateAdminOrderStatus` in transactions/atomic guards, and ensured all Socket.IO emits execute strictly after database commit.
- **Socket.IO Authentication, Room Security & Single-Delivery Emits:**
  - Hardened [sockets/index.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/sockets/index.js): rejected suspended/mismatched-role connections, scoped open assignment broadcasts to `delivery:approved` excluding `declinedBy` users (`emitDeliveryAssignmentOffer`), validated ObjectId + fresh DB ownership on `order:join` with explicit `ack`/error feedback, added `evictUserFromOrderRoom()`, `syncDeliveryPartnerRoom()`, and `disconnectUserSockets()`, scoped `delivery:location` with `{ includeAdmin: false }`, and chained `.to(...)` targets in `emitToOrder()` to eliminate duplicate room emits.
- **Frontend Real-Time Reactivity, Deduplication & Reconnect Recovery:**
  - Updated [useSocket.js](file:///d:/Full%20Stack%20Projects/Project%201/client/src/hooks/useSocket.js) with reactive `useSocket()` (`useSyncExternalStore`), dynamic token callback on reconnects, `resolveSocketUrl()` origin fallback from `VITE_API_BASE_URL`, `markSocketEventProcessed()` deduplication cache, and `isFreshOrderEvent()` stale-version guard.
  - Updated [StatusBadge.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/components/common/StatusBadge.jsx), [NotificationBell.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/components/common/NotificationBell.jsx), [OrderDetailPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/customer/OrderDetailPage.jsx), [OrdersPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/customer/OrdersPage.jsx), [RestaurantOrdersPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/restaurant/RestaurantOrdersPage.jsx), [DeliveryPages.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/delivery/DeliveryPages.jsx), and [AdminManagementPages.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/admin/AdminManagementPages.jsx) for live lifecycle sync, reconnect room rejoin + API recovery, duplicate prevention, and `DELIVERY_FAILED` UI handling.

### Automated Verification Results
- **Backend Suite (`npm --workspace=server run test`):** `11/11` files passed, `51/51` tests passed ([orderLifecycleAndSocket.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/orderLifecycleAndSocket.test.js) `4/4` covering full happy-path Socket.IO flow, cross-user/unapproved isolation, room rejection/eviction, invalid/duplicate transitions, concurrent cancel-vs-preparing and rider-claim races, Razorpay failure/verify, `DELIVERY_FAILED` refund lifecycle, concurrent refund guard, reconnect state recovery, admin transition rules, suspended socket disconnection, zero events on failed transitions, and monotonic `statusVersion`).
- **Frontend Suite (`npm --workspace=client run test`):** `6/6` files passed, `20/20` tests passed ([realtimeOrderLifecycle.test.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/test/realtimeOrderLifecycle.test.jsx) `3/3`).
- **Frontend Production Build (`npm --workspace=client run build`):** Passed cleanly (`dist/assets/index-BPh0uC4R.js` built in `34.52s`).
- **Dependency Audits (`npm --workspace=server audit --omit=dev` & `npm --workspace=client audit --omit=dev`):** `0` vulnerabilities in both workspaces.

### Remaining Risks & Notes
- **Multi-Instance Horizontal Scaling:** Current Socket.IO uses the built-in in-memory adapter (sufficient for single-instance Render web service); scaling to multiple backend replicas would require adding `@socket.io/redis-adapter`.
- **Deployment Status:** Deployed to both **Render** and **Vercel** via `main` commit `9dcab0d`.

### Phase 8 Production Deployment & Live Verification (2026-12-08)
- **Git Commit & Push:** `9dcab0d` (`Phase 8: enforce order lifecycle state machine, harden Socket.IO auth/rooms, and add realtime reconnect recovery`) pushed to `origin/main` (`22` approved files; `client/.gitignore` excluded; zero `.env`, credential, or secret leaks).
- **Frontend Deployment (Vercel):** Deployment `dpl_2zC7WGtNcZL6ZKdMDb5pTrryjaBY` (`READY`, production alias `https://foodweb-eight-chi.vercel.app`, deployment URL `https://foodweb-dvsvv0f3w-asavivek.vercel.app`). Verified `200 OK` on `/`, `/account/orders`, `/restaurant/orders`, `/delivery/active-order`, and `/admin/orders`.
- **Backend Deployment (Render):** Auto-deployed commit `9dcab0d` to `https://foodweb-api-xf1o.onrender.com/api/v1` (`lastConnectedAt: 2026-12-08T02:41:01.670Z`).
- **Live API, RBAC & Socket.IO Verification (Non-Destructive):**
  - `GET /api/v1/health`: `200 OK`, `status: "OK"`, `database: "CONNECTED"` (`readyState: 1`, `reconnectCount: 0`, `environment: "production"`).
  - Order APIs & RBAC: unauthenticated `GET /api/v1/orders` -> `401`; `CUSTOMER` login -> `200`, `GET /api/v1/orders` -> `200` (`0` orders), cross-role `GET /api/v1/restaurant/orders` -> `403`; `DELIVERY` login -> `200`, Phase 8 `POST /api/v1/delivery/orders/000000000000000000000000/fail` (`{ reason: "abc" }`) rejected at Zod validation (`400`, `"Failure reason must be at least 5 characters"`) before any DB mutation, followed by `/api/v1/auth/logout`.
  - Live Socket.IO (`https://foodweb-api-xf1o.onrender.com`): unauthenticated socket rejected (`"Socket authentication required"`); `CUSTOMER` & `DELIVERY` tokens connected cleanly (`connected: true`); unauthorized/arbitrary `order:join` attempts returned `{ ok: false, error: "Invalid order ID" }` and `{ ok: false, error: "Order not found" }`. No production orders, payments, or refunds were created or modified.

---

## Phase 9 – Razorpay Payment Integration (Completed Locally)

### Audit Findings
1. **Service Caching & Verification Match Gaps:**
   - [razorpayService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/razorpayService.js) cached a singleton `Razorpay` client without checking if `RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET` changed and did not validate currency (`INR`) or refund amounts strictly.
   - `verifyPayment()` in [paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js) allowed creating a fallback `Payment` record even when no matching server-created `(orderId, providerOrderId)` existed, lacked amount/currency/closed-order checks before marking `FAILED`, and `createPaymentOrder()` lacked `DELIVERY_FAILED` / `REFUND_PENDING` closure guards and concurrent in-flight deduplication.
2. **Webhook Idempotency & Missing Refund Webhook Handlers:**
   - `handleRazorpayWebhook()` handled `payment.captured` and `payment.failed` without validating webhook `amount`/`currency`, without creating an idempotent `ORDER_PAYMENT` `Transaction`, without queueing a refund if a late capture arrived after order cancellation, and without handling `refund.created` / `refund.processed` / `refund.failed` events.
3. **Partial Refunds & Refund Cap Gaps:**
   - [Payment.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/Payment.js) and [Refund.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/Refund.js) lacked `PARTIALLY_REFUNDED`, `refundedAmount`, and partial-refund audit history (`partialRefunds`), and there was no customer refund-request route or partial refund amount validation against `capturedAmount - refundedAmount`.
4. **Frontend Retry Payment & Failure Handling Gaps:**
   - [CheckoutPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/customer/CheckoutPage.jsx) did not attach `payment.failed` handlers or preserve an inline Retry Payment flow reusing the existing order (`idempotencyKey`), and [OrderDetailPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/customer/OrderDetailPage.jsx) lacked an online `Retry Payment` / `Complete Payment` trigger for eligible `FAILED`/`PENDING` Razorpay orders.

### Fixes Implemented
- **Razorpay Service, Config & Schema Hardening:**
  - Updated [razorpayService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/razorpayService.js) with credential-aware client initialization, strict `INR` & `>= ₹1` validation on orders and refunds, timing-safe SHA-256 HMAC verification (`crypto.timingSafeEqual`), and safe `503` responses when keys are unconfigured.
  - Updated [constants.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/utils/constants.js), [Payment.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/Payment.js), and [Refund.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/Refund.js) with `PARTIALLY_REFUNDED`, `PARTIALLY_PROCESSED`, `FAILED`, `refundedAmount`, `refundType`, `partialRefunds`, and `processedWebhookIds` while keeping Phase 4 unique constraints (`Refund.orderId` & `Transaction { orderId, type }`) intact.
- **Payment Creation, Signature Verification, Webhooks & Partial/Full Refunds:**
  - Hardened [paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js) & [paymentRoutes.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/routes/paymentRoutes.js):
    - In-flight deduplication and reuse in `createPaymentOrder()`, rejecting closed/ineligible orders (`CANCELLED`, `RESTAURANT_REJECTED`, `DELIVERY_FAILED`, `REFUND_PENDING`, `REFUNDED`, `DELIVERED`) while permitting retry for `FAILED` payments.
    - Strict `(orderId, providerOrderId)` existence, currency (`INR`), amount (`order.total`), replay protection (`providerPaymentId`), atomic conditional updates inside `runWithOptionalTransaction()`, and safe failure logging without exposing secrets.
    - Idempotent `handleRazorpayWebhook()` for `payment.captured`, `payment.failed`, `refund.created`, `refund.processed`, and `refund.failed` using raw-body HMAC verification, `x-razorpay-event-id` deduplication, out-of-order protection, late-capture refund queueing, and idempotent `$setOnInsert` `Transaction` upserts.
    - Added customer `POST /api/v1/payments/refund-request` (ownership + balance validation) and upgraded admin `POST /api/v1/payments/refund` to support both full and incremental partial refunds up to `capturedTotal - alreadyRefunded`.
- **Frontend Checkout, Retry Payment & Admin Partial Refunds:**
  - Extracted shared [razorpayCheckout.js](file:///d:/Full%20Stack%20Projects/Project%201/client/src/utils/razorpayCheckout.js) helper handling script loading, `create-order`, `verify`, `payment.failed`, and `modal.ondismiss`.
  - Updated [CheckoutPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/customer/CheckoutPage.jsx), [OrderDetailPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/customer/OrderDetailPage.jsx), [StatusBadge.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/components/common/StatusBadge.jsx), and [AdminManagementPages.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/admin/AdminManagementPages.jsx) with in-page `Retry Payment`, loading locks, clear `PAID`/`FAILED`/`PARTIALLY_REFUNDED`/`REFUNDED` states, preserved COD checkout, and partial refund amount support.

### Automated Verification Results
- **Backend Suite (`npm --workspace=server run test`):** `12/12` files passed, `55/55` tests passed ([razorpayPayments.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/razorpayPayments.test.js) `4/4` covering missing credentials, mocked payment-order creation, invalid/valid signatures, retries, concurrent verification, idempotent/out-of-order webhooks, refund webhooks, partial + full refunds, capped refund amounts, duplicate refund locks, unauthorized attempts, and COD regression; updated [customerOrdering.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/customerOrdering.test.js#L683) for webhook idempotent `ORDER_PAYMENT` transaction logging and [orderLifecycleAndSocket.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/orderLifecycleAndSocket.test.js#L584-L597) to seed a matching `Payment` record before verifying).
- **Frontend Suite (`npm --workspace=client run test`):** `7/7` files passed, `22/22` tests passed ([razorpayCheckout.test.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/test/razorpayCheckout.test.jsx) `2/2`).
- **Frontend Production Build (`npm --workspace=client run build`):** Passed (`dist/assets/index-SsnKfJCT.js` built in `36.85s`).
- **Dependency Audits (`npm --workspace=server audit --omit=dev` & `npm --workspace=client audit --omit=dev`):** `0` vulnerabilities in both workspaces.

### Configuration Requirements & Remaining Risks
- **Required Environment Variables (not set in repo/production during audit):**
  - Backend (Render): `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (webhook endpoint `/api/v1/payments/webhook` subscribed to `payment.captured`, `payment.failed`, `refund.created`, `refund.processed`, `refund.failed`).
  - Frontend (Vercel): optional fallback `VITE_RAZORPAY_KEY_ID` (public key ID is also returned safely by `GET /api/v1/payments/config-status`); **never** set `RAZORPAY_KEY_SECRET` or `RAZORPAY_WEBHOOK_SECRET` in frontend env.
- **Remaining Risks & Notes:**
  - **Gateway Unconfigured Until Supplied:** While `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` remain unset in Render, Razorpay Checkout stays safely disabled on frontend (`COD` remains fully operational) and payment routes return HTTP `503`.
  - **Deployment Status:** Deployed to both **Render** and **Vercel** via `main` commit `0a67a88`.

### Phase 9 Production Deployment & Live Verification (2026-12-08)
- **Git Commit & Push:** `0a67a88` (`Phase 9: harden Razorpay payment flow, idempotent webhooks, partial/full refunds, and retry UI`) pushed to `origin/main` (`16` approved files; `client/.gitignore` excluded; zero `.env`, API key, or secret leaks). Included final concurrency guard hardening on partial refunds (`inFlightOrderRefunds` locked on `targetOrderId` + atomic `Payment` balance filter) and recovery verification on late-captured cancelled orders.
- **Frontend Deployment (Vercel):** Deployment `dpl_85iuvYyyQah9MuF8xAHqaNj5UVCG` (`READY`, production alias `https://foodweb-eight-chi.vercel.app`, deployment URL `https://foodweb-aanmz15r3-asavivek.vercel.app`). Verified `200 OK` on `/`, `/checkout`, `/account/orders`, and `/admin/refunds`.
- **Backend Deployment (Render):** Auto-deployed commit `0a67a88` to `https://foodweb-api-xf1o.onrender.com/api/v1` (`lastConnectedAt: 2026-12-08T09:08:33.646Z`).
- **Live Non-Destructive API & Payment Security Verification:**
  - `GET /api/v1/health`: `200 OK`, `status: "OK"`, `database: "CONNECTED"` (`readyState: 1`, `reconnectCount: 0`, `environment: "production"`).
  - `GET /api/v1/payments/config-status`: `200 OK`, `{ razorpayConfigured: false, keyId: "", currency: "INR" }` (confirms Razorpay remains safely disabled without exposing secrets).
  - Unauthenticated endpoint protection: `POST /api/v1/payments/create-order`, `/verify`, `/refund-request`, and `/refund` all returned `401`; `POST /api/v1/payments/webhook` with unconfigured webhook secret returned safe `503` (`"RAZORPAY_WEBHOOK_SECRET is not configured."`).
  - Authenticated `CUSTOMER` session (`200` login, `200` logout): `POST /api/v1/payments/refund` rejected with `403` (`"Access denied. Required role: ADMIN."`), `POST /api/v1/payments/create-order` and `/verify` returned safe `503` (`"Online payment is unavailable because Razorpay credentials are not configured."` / verification unavailable), and `POST /api/v1/payments/refund-request` (`{ reason: "ab" }`) rejected at Zod validation (`400`, `"Refund reason is required"`). No real payments, refunds, credentials, or order data were touched.

---

## Phase 10 – Cloudinary Image Upload & Storage Audit (Audit Only)

> **Audit Verdict:** **DO NOT ENABLE IN PRODUCTION YET** until Priority 1 security & data-integrity fixes (magic-byte file validation, `publicId` ownership/IDOR prevention, post-DB-commit asset deletion, private KYC asset handling, and upload rate/role limits) are implemented and tested.

### 14-Area Audit Findings (`PASS` / `WARNING` / `FAIL`)

1. **Cloudinary Configuration & Environment Variables — `PASS` (with `WARNING`):**
   - **PASS:** [env.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/config/env.js#L23-L25) and [cloudinaryService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/cloudinaryService.js#L6-L25) keep `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` strictly server-side, enforce `secure: true`, and return safe `503` when unconfigured. `/api/v1/uploads/status` returns only `{ cloudinaryConfigured: boolean }`.
   - **WARNING:** `cloudinary.config(...)` is called redundantly on every request, no startup config warning is emitted, and private asset delivery (`type: 'authenticated'` / `'private'`) is not configured for sensitive documents.

2. **Image Upload Endpoints & Authentication — `WARNING`:**
   - **PASS:** [uploadRoutes.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/routes/uploadRoutes.js#L8-L9) enforces `authenticateUser` on both `GET /api/v1/uploads/status` and `POST /api/v1/uploads/image`.
   - **WARNING:** `POST /api/v1/uploads/image` has **no role-based folder authorization** (any `CUSTOMER` can upload to `foodweb/logos`, `foodweb/banners`, or `foodweb/menu`), **no dedicated upload-specific rate limiter** to prevent Cloudinary quota/memory abuse, and **no authenticated delete endpoint** for unused/abandoned uploads.

3. **Restaurant Menu Image Uploads — `WARNING`:**
   - **PASS:** [RestaurantMenuPage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/restaurant/RestaurantMenuPage.jsx#L272-L277) uploads via `folder="foodweb/menu"`, [menuController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/menuController.js#L28-L33) enforces `http(s)://` URLs and restaurant ownership/status checks, and `updateMenuItem`/`deleteMenuItem` invoke `deleteImage()`.
   - **WARNING:** See Areas 9 & 12 — old `publicId` is deleted *before* `item.save()`, clearing an image (`url: '', publicId: ''`) skips `deleteImage()`, and supplied `publicId` ownership is not verified.

4. **Restaurant Profile & Logo Uploads — `WARNING`:**
   - **PASS:** [RestaurantProfilePage.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/restaurant/RestaurantProfilePage.jsx#L148-L159) uploads logos/banners to `foodweb/logos` & `foodweb/banners`, and [restaurantController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/restaurantController.js#L343-L397) validates owner/admin access and `http(s)://` URLs.
   - **WARNING:** `deleteImage()` runs *before* `restaurant.save()`, clearing `logo`/`banner` to empty leaves old Cloudinary assets intact, and `publicId` ownership is not validated.

5. **Delivery Partner Document (KYC) Uploads — `FAIL`:**
   - **FAIL:** [DeliveryPages.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/delivery/DeliveryPages.jsx#L918-L929) uploads sensitive KYC documents (Driving License / Aadhar) using generic `folder="foodweb/uploads"`, storing them as **publicly accessible Cloudinary URLs** instead of authenticated/private resources.
   - **FAIL:** [deliveryController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/deliveryController.js#L879-L912) never calls `deleteImage()` when a partner removes or replaces KYC documents, leaving sensitive IDs orphaned in Cloudinary storage indefinitely. PDF KYC uploads are also unsupported.

6. **File Type, MIME Type & File Size Validation — `FAIL`:**
   - **PASS:** [upload.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/middleware/upload.js#L4-L22) enforces a `5 MB` cap and `['image/jpeg', 'image/png', 'image/webp']` MIME check, with `MulterError` mapped cleanly to HTTP `400` in [errorHandler.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/middleware/errorHandler.js#L32-L34).
   - **FAIL:** **No magic-byte signature validation.** `fileFilter` trusts only the client-supplied `Content-Type` (`file.mimetype`), allowing non-image payloads (HTML/SVG/executables/polyglots) with a spoofed `image/jpeg` header into server memory and Cloudinary upload streams.

7. **Image Resizing, Compression & Optimization — `WARNING`:**
   - **PASS:** [cloudinaryService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/cloudinaryService.js#L36) applies `{ quality: 'auto', fetch_format: 'auto', width: 1600, crop: 'limit' }` and `resource_type: 'image'`.
   - **WARNING:** Uniform `1600px` limit applies identically to small avatars/logos and banners; no explicit EXIF/GPS metadata stripping policy is documented/enforced per folder (critical for avatars and delivery KYC).

8. **Cloudinary Folder Organization — `FAIL`:**
   - **FAIL:** `ALLOWED_FOLDERS` in [uploadController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/uploadController.js#L6-L13) does not match actual UI callers: [CustomerReviewsAndSupport.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/pages/customer/CustomerReviewsAndSupport.jsx#L165) requests `foodweb/support` (silently redirected to `foodweb/uploads` instead of `foodweb/tickets`), and delivery KYC uses generic `foodweb/uploads`. Folders are not tenant/user-prefixed (e.g., `foodweb/menu/<restaurantId>` or `foodweb/kyc/<userId>`), preventing prefix-based ownership enforcement.

9. **Secure Deletion & Replacement of Old Images — `FAIL`:**
   - **FAIL:** **Pre-save deletion data-loss bug** in [menuController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/menuController.js#L220-L229), [restaurantController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/restaurantController.js#L383-L391), and [userController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/userController.js#L54-L63): `deleteImage(oldPublicId)` executes *before* `await *.save()`. A failed DB save permanently destroys the existing image.
   - **FAIL:** Clearing an image (`url: '', publicId: ''`) bypasses `deleteImage()` in menu, restaurant, and user updates, and `deleteImage()` ignores `'not found'` vs real API errors cleanly without logging.

10. **Error Handling & Failed Upload Recovery — `WARNING`:**
    - **PASS:** Missing files return `400`, Multer errors return `400`, missing Cloudinary credentials return `503`.
    - **WARNING:** `uploadImageBuffer()` forwards raw SDK `error.message` into `502` responses (`Cloudinary upload failed: ...`), has no `timeout` configured on `upload_stream`, and lacks stream `'error'` handler cleanup guarantees.

11. **Frontend Upload Progress & Error Handling — `WARNING`:**
    - **PASS:** [ImageUploader.jsx](file:///d:/Full%20Stack%20Projects/Project%201/client/src/components/common/ImageUploader.jsx) validates MIME & `5 MB` size client-side, resets input value on error, shows spinner + unconfigured status hint, and displays error toasts.
    - **WARNING:** No `onUploadProgress` numeric progress bar; `cloudinaryReady` defaults `true` while `/uploads/status` is still loading or errored (`uploadStatus?.cloudinaryConfigured !== false`); no explicit "Remove / Clear Image" button; re-uploading replaces frontend state without cleaning up previously uploaded-but-unsaved Cloudinary assets.

12. **Authorization & IDOR Vulnerabilities — `FAIL`:**
    - **FAIL (Critical Cross-Tenant IDOR Deletion):** Controllers store client-supplied `publicId` values without verifying ownership or FoodWeb folder ownership. User A can save User B's `publicId` on User A's dish/profile/logo, then replace or delete User A's record — triggering `deleteImage(oldPublicId)` and **deleting User B's production Cloudinary asset**.
    - **FAIL (Unsafe URL Schemes):** [userController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/userController.js#L16) (`profileImage.url`) and [supportController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/supportController.js#L22) (`attachments[].url`) use `z.string().url()` instead of `https?://` checks, permitting dangerous schemes like `javascript:`.

13. **Temporary File & Memory Management — `PASS` (with `WARNING`):**
    - **PASS:** [upload.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/middleware/upload.js#L7-L22) uses `multer.memoryStorage()` (`5 MB` limit), leaving zero temporary files on Render disk.
    - **WARNING:** Multiple concurrent `5 MB` uploads could pressure Render memory unless throttled with a dedicated upload rate limiter, `files: 1` limit, and upload-stream timeouts.

14. **Production Configuration Requirements — `FAIL` (Not Yet Ready):**
    - Required Render environment variables: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (never expose `API_KEY`/`API_SECRET` to Vercel/client).
    - Because of the **FAIL** findings above (spoofed MIME bypass, cross-tenant `publicId` deletion IDOR, pre-save image destruction, public KYC storage, unsafe `javascript:` URL validation in profile/support, and unthrottled upload access), **Cloudinary should NOT be enabled in production until fixes are implemented.**

### Recommended Fixes (Priority Order)
1. **Priority 1 (Critical Security):** Validate image magic bytes (JPEG/PNG/WebP buffer signatures) server-side in `upload.js`/`uploadController.js`, enforce strict `publicId` ownership/tenant prefix checks (ideally scoping `publicId` to `user._id` or tracking issued upload ownership), and restrict `profileImage`/`support` URLs to `http(s)://`.
2. **Priority 1 (KYC Privacy):** Store delivery partner KYC documents in authenticated/private Cloudinary mode (`type: 'authenticated'` or `'private'`, short-lived signed delivery URLs for Admin/owner only) and add `deleteImage()` cleanup when KYC documents are removed/replaced.
3. **Priority 2 (Data Integrity):** Move `deleteImage(oldPublicId)` strictly *after* `await *.save()` commits across `menuController`, `restaurantController`, and `userController`, and delete previous images when fields are cleared (`publicId: ''`).
4. **Priority 2 (RBAC, Rate Limiting & Folders):** Restrict `ALLOWED_FOLDERS` by user role (`foodweb/menu`, `foodweb/logos`, `foodweb/banners` -> `RESTAURANT`/`ADMIN`; `foodweb/kyc` -> `DELIVERY`; `foodweb/support` aligned with UI; `foodweb/avatars` -> any authenticated user), add a strict upload rate limiter (`e.g. 20 req / 15 min`), and add explicit upload timeout + sanitized error logging.
5. **Priority 3 (UX & Cleanup):** Add numeric upload progress (`onUploadProgress`), explicit image-clear control, safe `cloudinaryReady === true` loading guard, and size-preset transformations (`avatars`/`logos` vs `banners`/`menu`).

### Tests Needed (For Phase 11 Implementation)
- Spoofed MIME file upload rejection (magic-byte check failing HTML/text/SVG disguised as `image/jpeg`).
- Cross-tenant `publicId` IDOR rejection (User A attempting to inject/trigger deletion of User B's `publicId`).
- Role-restricted folder enforcement (`CUSTOMER` blocked from `foodweb/menu`/`foodweb/logos`/`foodweb/kyc`).
- Post-save deletion order (failed DB save preserves old image; clearing image deletes old `publicId`; delivery KYC doc removal deletes old Cloudinary asset).
- Upload rate-limit enforcement, `userController`/`supportController` `javascript:` URL rejection, and frontend `ImageUploader` progress/loading/clear/error-recovery tests.

---

### Phase 10 Implementation & Verification Results (2026-12-08)

> **Post-Fix Readiness Verdict:** **SAFE TO CONFIGURE IN PRODUCTION** (awaiting deployment approval and configuration of `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` on Render).

#### Fixes Implemented
1. **Asset Ownership & Cross-Tenant IDOR Protection (`UploadedAsset`, `assetService.js`, entity controllers):**
   - Registered every uploaded asset (`publicId`, `folder`, `format`, `deliveryType`, `isPrivate`, `ownerId`, `ownerRole`, `restaurantId`, `entityType`, `entityId`) in MongoDB (`server/src/models/UploadedAsset.js`).
   - Verified `publicId` ownership via `verifyOwnedAssetForEntity` across `menuController.js`, `restaurantController.js`, `userController.js`, `deliveryController.js`, and `supportController.js`, blocking cross-tenant `publicId` injection and unauthorized `DELETE /api/v1/uploads/image` calls (`403`).
2. **Magic-Byte File Signature Validation (`upload.js`, `uploadController.js`):**
   - Added `detectImageSignature` + `validateImageSignatureMiddleware` inspecting JPEG (`FF D8 FF`), PNG (`89 50 4E 47 ...`), and WebP (`RIFF....WEBP`) binary headers against the declared MIME type, keeping `multer.memoryStorage()`, `5 MB` max size, and `files: 1`. Availability check (`isCloudinaryConfigured()`) runs cleanly before binary inspection so unconfigured environments still return HTTP `503`.
3. **Private Delivery KYC Storage & Signed Access (`cloudinaryService.js`, `assetService.js`, `deliveryController.js`, `adminController.js`, `authController.js`, `DeliveryPages.jsx`):**
   - Routed delivery KYC document uploads to `folder="foodweb/kyc"` stored with Cloudinary `type: 'authenticated'` (`isPrivate: true`).
   - Scrubbed permanent public KYC URLs from persistence, added short-lived signed download URLs (`generateSignedAssetUrl`) hydrated exclusively for the owning delivery partner (`authController.js`, `deliveryController.js`) and `ADMIN` (`adminController.js`), enforced `403` isolation on `GET /api/v1/uploads/kyc/signed-url`, and added cleanup for removed/replaced KYC documents.
4. **Post-Save Asset Deletion & Multi-Reference Preservation:**
   - Updated `menuController.js`, `restaurantController.js`, `userController.js`, and `deliveryController.js` to commit database updates before removing old assets (`safeDeleteAssetIfUnreferenced`), preserve existing images when DB writes fail, clean up old Cloudinary assets on explicit field clearing (`publicId: ''`), and avoid deleting assets still referenced via `isAssetStillReferenced`.
5. **Role-Restricted Folders, Rate Limiting, EXIF Stripping & Hardened Error/Stream Handling:**
   - Enforced `assertFolderAuthorizedForRole` (`CUSTOMER` blocked from restaurant/KYC folders; `foodweb/support` aligned with frontend support ticket uploads).
   - Added `uploadRateLimiter` (`25` requests / 15 min per authenticated user/IP), per-folder transformation presets + `flags: 'strip_profile'`, `http(s)://` URL scheme validation on user avatars and support attachments, upload stream timeout (`15000ms`) with `destroy()` error cleanup, and sanitized `502`/`504` responses without leaking raw Cloudinary internals.
6. **Frontend `ImageUploader` UX (`client/src/components/common/ImageUploader.jsx`):**
   - Added Axios `onUploadProgress` numeric percentage indicator, explicit Clear button, strict `cloudinaryConfigured === true` readiness gating, status check retry control, and upload retry action on failure.

#### Files Added & Modified (Uncommitted — Pending Deployment Approval)
- **Backend New:** `server/src/models/UploadedAsset.js`, `server/src/services/assetService.js`, `server/tests/cloudinaryUploads.test.js`
- **Backend Updated:** `server/src/services/cloudinaryService.js`, `server/src/middleware/upload.js`, `server/src/middleware/rateLimiter.js`, `server/src/routes/uploadRoutes.js`, `server/src/controllers/uploadController.js`, `server/src/controllers/menuController.js`, `server/src/controllers/restaurantController.js`, `server/src/controllers/userController.js`, `server/src/controllers/deliveryController.js`, `server/src/controllers/supportController.js`, `server/src/controllers/adminController.js`, `server/src/controllers/authController.js`, `server/tests/orderLifecycleAndSocket.test.js`
- **Frontend New:** `client/src/test/cloudinaryUpload.test.jsx`
- **Frontend Updated:** `client/src/components/common/ImageUploader.jsx`, `client/src/pages/delivery/DeliveryPages.jsx`

#### Verification Results (Post-Edit & Final Focused Security Review)
- **Backend Test Suite (`npm --workspace=server run test`):** `13/13` files passed, `60/60` tests passed (including `5/5` integration/security/recovery tests in `server/tests/cloudinaryUploads.test.js`).
- **Frontend Test Suite (`npm --workspace=client run test`):** `8/8` files passed, `24/24` tests passed (including `2/2` component tests in `client/src/test/cloudinaryUpload.test.jsx`).
- **Frontend Production Build (`npm --workspace=client run build`):** Passed (`dist/assets/index-Bz-EwbtZ.js` built cleanly in `19.59s`).
- **Production Dependency Audits (`npm --workspace=server audit --omit=dev` & `npm --workspace=client audit --omit=dev`):** `0` vulnerabilities in both workspaces.

#### Final Focused Security Review Findings (3 Areas Audited & Verified)
1. **Legacy KYC Privacy & Migration Strategy:**
   - **API Isolation Verified:** Customer orders (`orderController.getOrderById`), restaurant orders (`restaurantOrderController`), delivery assignment APIs, and `GET /api/v1/admin/users` (`-deliveryProfile.documents`) never expose KYC documents. Only the owning delivery partner (`/auth/login`, `/auth/me`, `/delivery/profile`, `/uploads/kyc/signed-url`) and dedicated Admin KYC review (`GET /api/v1/admin/delivery-partners`) access delivery documents.
   - **Legacy Limitation & Safe Migration Strategy:** Legacy documents saved prior to Phase 10 as URL-only records (`publicId: ''`) remain readable by direct public CDN link at the host level if previously uploaded as Cloudinary `type: 'upload'` or external HTTP(S) URLs. `hydrateSignedKycDocuments()` now marks them with `isLegacyPublicUrl: true` and `DeliveryPages.jsx` alerts partners to re-upload them privately. **Recommended migration once Cloudinary credentials are configured:** run a one-time idempotent script over `User.find({ role: 'DELIVERY', 'deliveryProfile.documents.publicId': '' })`, fetch/upload each asset to `folder: 'foodweb/kyc'` with `type: 'authenticated'`, create an `UploadedAsset` (`isPrivate: true`), replace `doc.publicId` + clear `doc.url = ''` in MongoDB, and destroy any old public Cloudinary resource.
2. **Abandoned Upload Cleanup & Recovery:**
   - Fixed `ImageUploader.jsx` `handleClear` and in-session replacement so clearing or superseding an uploaded `publicId` invokes `DELETE /api/v1/uploads/image` (`params` + `data`), while cleanly tolerating `404`/`409` on already-attached entities (which continue to clean up on parent entity Save).
   - Fixed `uploadController.deleteUploadedAsset` to return HTTP `502` on transient Cloudinary destroy failure instead of `200`, keeping the `UploadedAsset` record intact for user Retry Delete (`ImageUploader.jsx`) or Admin `POST /api/v1/uploads/retry-cleanup`. Backend ownership (`403`) and multi-reference (`409`) checks prevent cross-user or in-use deletion.
3. **Asset Registry Consistency:**
   - Verified `UploadedAsset` creation on upload, entity binding (`MenuItem`, `Restaurant`, `User`, `SupportTicket`) after persistence, pre-delete `save()` guarantees (DB failure preserves prior assets), shared-reference preservation via `isAssetStillReferenced()`, and persistent failure telemetry (`cleanupFailed`, `cleanupAttempts`, `lastCleanupError`, `lastCleanupAt`) with Admin `POST /api/v1/uploads/retry-cleanup`.
- **Git & Secret Scan:** Inspected `git status --short` and `git diff` across all modified files — zero `.env` files, private keys, or upstream credentials staged/included (`client/.env`, `client/.env.local`, `server/.env` remain gitignored). No commits, pushes, deploys, or production Cloudinary configurations were executed.

---

### Phase 10 Production Deployment & Live Verification (2026-12-08)

- **Deployed Git Commit:** `04acbbc` (`04acbbc5ef6a9043f5fe7e8377c9f58567791338` on `origin/main`)
- **Backend Deployment (Render):** Auto-deployed commit `04acbbc` to `https://foodweb-api-xf1o.onrender.com/api/v1` (`lastConnectedAt: 2026-12-08T09:52:35.463Z`).
- **Frontend Deployment (Vercel):** Deployment `dpl_8akNM6mjCpRxDFAgyiTjYyAEcZbf` (`READY`, URL `https://foodweb-4341ozg5c-asavivek.vercel.app`, production alias `https://foodweb-eight-chi.vercel.app`, bundle `index-DNPWF68P.js`).
- **Live Backend Security & Upload Probes (Non-Destructive, Cloudinary Unconfigured):**
  - `GET /api/v1/health`: `200 OK`, `status: "OK"`, `database: "CONNECTED"` (`readyState: 1`, `reconnectCount: 0`, `environment: "production"`).
  - Unauthenticated requests: `GET /api/v1/uploads/status`, `POST /api/v1/uploads/image`, `DELETE /api/v1/uploads/image`, `GET /api/v1/uploads/kyc/signed-url`, and `POST /api/v1/uploads/retry-cleanup` all returned `401`.
  - Authenticated `CUSTOMER` session (`200` login, `200` logout):
    - `GET /api/v1/uploads/status`: `200 OK`, `{ cloudinaryConfigured: false }`.
    - `POST /api/v1/uploads/image` (valid JPEG header/MIME probe): `503`, `"Cloudinary is not configured in this environment."`.
    - `GET /api/v1/uploads/kyc/signed-url`: `400` (`publicId` required) / `404` (`nonexistent_probe`).
    - `DELETE /api/v1/uploads/image`: `404` (`nonexistent_probe`, leaving production assets untouched).
    - `POST /api/v1/uploads/retry-cleanup`: rejected with `403` (`"Access denied. Required role: ADMIN."`, no cleanup job executed).
- **Live Frontend Verification:**
  - HTTP `200 OK` (`FoodWeb`, `index-DNPWF68P.js`) on `/`, `/checkout`, `/account/profile`, `/restaurant/dashboard`, `/delivery/dashboard`, `/admin`, and `/admin/dashboard`.
  - Browser verification across `/`, `/checkout`, `/account/profile`, `/restaurant/dashboard`, `/delivery/dashboard`, and `/admin` confirmed clean homepage hydration (`3` restaurants, `8` dish cards) and `/login` protection redirects with `0` uncaught JavaScript console or page errors.
- **Live Regression Checks:**
  - Customer login (`200`), cross-role RBAC isolation (`403` for Customer on `/restaurant/orders`, `/delivery/assignments`, `/admin/dashboard`), non-destructive store/COD order paths (`GET /restaurants` `200` `count=3`, `GET /orders` `200`, `GET /cart` `200`), and `GET /api/v1/payments/config-status` (`200`, `{ razorpayConfigured: false }`).
  - Cloudinary production credentials remain unconfigured; no legacy KYC migration or production asset cleanup/mutation was executed.

---

## Phase 11 – Email Notifications Audit (Audit Only)

> **Audit Verdict:** **PARTIALLY IMPLEMENTED / NOT PRODUCTION-READY FOR RELIABLE TRANSACTIONAL DELIVERY** — Auth verification/reset and basic order placement hooks degrade safely while SMTP is unconfigured, but **HTML escaping gaps**, **forgot-password account enumeration**, **missing timeouts/retries/idempotency**, **missing order/payment/refund/support/security emails**, and **missing integration tests** must be addressed before configuring live SMTP credentials.

### 1. Existing Implementation & Environment Status
- **Provider & Transport:** `nodemailer@10.6.4` ([server/package.json](file:///d:/Full%20Stack%20Projects/Project%201/server/package.json#L28)) via [emailService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/emailService.js) using a singleton `transporter` cached in memory (`EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_FROM`).
- **Integration Points:**
  - Direct emails (`await`): `sendVerificationEmail` (`register`, `resendVerification`) and `sendPasswordResetEmail` (`forgotPassword`) in [authController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/authController.js).
  - Event notifications (`fire-and-forget`): `createNotification({ ..., emailTo = null })` in [notificationService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/notificationService.js), currently passing `emailTo` in **only 1 location** (`orderController.js` customer `Order Placed`).
- **SMTP Configuration Status (Names Only, Values Never Exposed):**
  - **Development:** `EMAIL_HOST`, `EMAIL_USER`, and `EMAIL_PASSWORD` are unset (`EMAIL_PORT` defaults `587`, `EMAIL_FROM` defaults `"FoodWeb <noreply@foodweb.app>"`, `CLIENT_URL` defaults `http://localhost:5173`).
  - **Production ([render.yaml](file:///d:/Full%20Stack%20Projects/Project%201/render.yaml#L39-L48)):** `EMAIL_HOST`, `EMAIL_USER`, and `EMAIL_PASSWORD` are empty (`""`), so `isEmailConfigured()` safely evaluates `false`.
- **Execution Mode & Failure Handling:** Auth endpoints block on `await sendEmail(...)` without Nodemailer timeouts; `notificationService.js` swallows rejections (`.catch(() => {})`) with zero retries, zero delivery logging, and zero outbox persistence.

### 2. Working vs Missing Notification Coverage
| # | Notification Scenario | Code Status | Connected to Event? | Recipient | On Delivery Failure |
| --- | --- | --- | --- | --- | --- |
| 1 | Registration & email verification | `PARTIAL` | Yes (`register`, `resendVerification`) + `/verify-email` UI; no UI resend trigger; `isEmailVerified` unenforced | Registering user | Returns `{ sent: false }`; signup still succeeds |
| 2 | Password reset | `PARTIAL` | Yes (`forgotPassword`, `resetPassword`) + UI routes | Requesting active user | Returns HTTP `200`; exposes `data.emailConfigured`/`emailSent` |
| 3 | Order confirmation | `PARTIAL` | Yes (`createOrder` passes `emailTo`) — fires even on unpaid Razorpay orders; minimal 1-line body | Customer | Swallowed silently (`.catch(() => {})`) |
| 4 | Payment success & failure | `MISSING` | `verifyPayment` creates in-app only (`emailTo` omitted); Razorpay webhooks trigger zero emails | Customer | Not triggered |
| 5 | Restaurant receives new order | `MISSING` | `createOrder` notifies `restaurant.ownerId` in-app only (`emailTo` omitted) | Restaurant owner | Not triggered |
| 6 | Restaurant accepts / rejects order | `MISSING` | `acceptOrder` / `rejectOrder` notify customer in-app only (`emailTo` omitted) | Customer | Not triggered |
| 7 | Order preparing & ready for pickup | `MISSING` | `PREPARING` notifies customer in-app only; `READY_FOR_PICKUP` emits Socket.IO offer only | Customer / Riders | Not triggered |
| 8 | Delivery partner assignment | `MISSING` | `acceptAssignment` notifies customer in-app only (`emailTo` omitted) | Customer / Rider | Not triggered |
| 9 | Picked up & out for delivery | `MISSING` | `updateDeliveryOrderStatus` notifies customer in-app only (`emailTo` omitted) | Customer | Not triggered |
| 10 | Order delivered | `MISSING` | `updateDeliveryOrderStatus` notifies customer in-app only (no itemized email receipt) | Customer | Not triggered |
| 11 | Cancellation & refund updates | `MISSING` | Customer cancel, `DELIVERY_FAILED`, admin cancel, `processRefund`, & refund webhooks omit `emailTo` | Customer / Restaurant | Not triggered |
| 12 | Support ticket updates | `MISSING` | `createTicket`, `replyToTicket`, and admin `updateAdminTicket` create zero notifications/emails | Customer / User | Not triggered |
| 13 | Account & security notifications | `MISSING` | `changePassword`, `logoutAll`, `resetPassword` completion, user/restaurant suspension emit zero emails; partner approval/rejection is in-app only | Account owner / Partner | Not triggered |

### 3. Security Findings
- **High — Unescaped HTML Injection / Phishing in Email Bodies:** [emailService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/emailService.js#L59) and [notificationService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/notificationService.js#L32) interpolate `${user.name}`, `${title}`, and `${message}` directly into HTML without escaping (`& < > " '`), permitting forged HTML/links inside trusted FoodWeb-signed emails.
- **High — User Enumeration via `forgotPassword` Response Shape:** [authController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/authController.js#L413-L446) returns `{ message: '... generated.' }` without `data` for nonexistent/suspended accounts vs `{ message: '... sent.', data: { emailConfigured, emailSent } }` for active accounts, allowing unauthenticated email enumeration.
- **Medium — Per-Account Email Rate Limiting & Uninvalidated Reset Tokens:** `forgotPassword` and `resendVerification` share IP-based `sensitiveRateLimiter` (`15` req / 15m) with no per-email cooldown; `register` uses `authRateLimiter` (`25` req / 15m); `forgotPassword` does not invalidate prior unused `PasswordResetToken` rows for the user.
- **Medium — Production `CLIENT_URL` & TLS Hardening:** `validateSecurityEnv()` in [env.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/config/env.js#L37-L49) does not validate `CLIENT_URL` format (HTTPS, no trailing slash); `emailService.js` sets `secure: EMAIL_PORT === 465` without explicit STARTTLS enforcement (`requireTLS`) or caller address validation inside `sendEmail`.
- **Low — Missing Security Alert Emails & Token Entropy Consistency:** No security alert is sent on `changePassword`, `resetPassword`, or `logoutAll`; verification uses 24 bytes vs reset 32 bytes.

### 4. Reliability & Template Findings
- **Reliability Gaps:**
  - No `connectionTimeout`, `greetingTimeout`, or `socketTimeout` on Nodemailer transporter (`auth` routes can hang waiting for dead SMTP sockets).
  - No retry mechanism with exponential backoff + max retry cap, no `EmailLog` / outbox collection, no duplicate-delivery idempotency key (e.g. `(eventType, orderId, statusVersion)` or webhook retry guard), and no `transporter.verify()` readiness check or sanitized failure telemetry (`PII`-free logging).
  - *Working Safeguard:* Sync `sendEmail()` and fire-and-forget `createNotification()` catch errors internally so SMTP failures do not roll back orders, payments, or status updates.
- **Template Quality Gaps:**
  - Generic 1-line `<p>${message}</p>` for notifications lacks itemized order/refund/support tables, direct CTA links, `<html lang="en">` / viewport meta / Outlook table wrappers, visible raw-URL fallback text inside HTML, branded footer (`support@foodweb.app`), and WCAG AA button contrast (`#FFFFFF` on `#F15A24` is ~3.1:1 vs `#C2410C` > 4.5:1).

### 5. Test Coverage Gaps
- **Existing Coverage:** [services.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/services.test.js#L11-L65) checks unconfigured SMTP fallback + mocked transport error; [auth.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/auth.test.js#L151-L182) exercises DB reset token only. Both run fully offline without real SMTP.
- **Missing Tests:** Integration tests using `nodemailer.createTransport({ jsonTransport: true })` or transport spies covering HTML escaping, `/forgot-password` anti-enumeration identical responses, per-user cooldowns, retry backoff & retry limit enforcement, duplicate-event idempotency keys, order/payment/webhook/cancellation/refund/support/security email triggers, and non-blocking order/payment behavior when SMTP fails or times out.

### 6. Required Environment Variables & Configuration Gaps
- **Required Backend Variables (Render — Never Expose via `VITE_`):** `EMAIL_HOST`, `EMAIL_PORT` (`587` STARTTLS or `465` SSL), `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_FROM` (must match an SPF/DKIM-verified sender domain on the chosen SMTP provider — default `noreply@foodweb.app` will fail DMARC without domain verification), and `CLIENT_URL` (`https://foodweb-eight-chi.vercel.app`, trimmed of trailing slash).
- **Safe Unconfigured Fallback:** Existing missing-SMTP behavior safely keeps auth, orders, and APIs running while `EMAIL_*` vars are empty.

### 7. Recommended Implementation Order & Outstanding Risks
1. **Security & Config Hardening:** Add strict HTML escaping utility, uniform `/forgot-password` responses (no `emailConfigured`/`emailSent` leak for active accounts), invalidate prior reset tokens, add per-email resend cooldown, enforce Nodemailer timeouts + `EMAIL_FROM`/`CLIENT_URL` validation.
2. **Reliable Delivery Engine (`EmailLog` + Retries + Idempotency):** Introduce bounded retry helper (`attempts <= 3` with backoff) + idempotency `dedupeKey` persistence to prevent duplicate order/payment/webhook emails and track failure state without PII/secret leakage, executing asynchronously so HTTP handlers stay fast.
3. **Branded Responsive Templates:** Create shared XSS-safe base layout (`<meta>`, table layout, accessible `#C2410C` CTA contrast, text fallback, itemized order/refund/support/security blocks).
4. **Full Event Wiring & UI Polish:** Wire `emailTo` (only after payment capture or COD confirmation for orders) across order acceptance/rejection/ready/delivery/cancellation, payment success/failure webhooks, refunds, support ticket replies, partner approval/suspension, security password/logout alerts, and optional frontend Resend Verification UI.
5. **Comprehensive Offline Test Suite:** Add full Vitest coverage with Nodemailer JSON/mock transport.
- **Outstanding Risks:** Deliverability in production requires SPF/DKIM/DMARC DNS records matching `EMAIL_FROM`; Render Free tier sleeps after 15 minutes of inactivity, meaning asynchronous email queues relying purely on in-memory `setTimeout` retries can be lost on spin-down unless persisted in MongoDB.

---

### Phase 11 Stage 1 Implementation & Verification Results (2026-12-08)

> **Stage 1 Status:** **COMPLETE (Local Verification Passed — Uncommitted, Pending Review & Stage 2 Approval)**  
> **SMTP Configuration:** **Unconfigured** (`EMAIL_HOST`, `EMAIL_USER`, `EMAIL_PASSWORD` remain unset; zero real emails sent).

#### Security & Validation Fixes Implemented (Including Post-Review Hardening)
1. **HTML, URL & Header Injection Protection ([html.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/utils/html.js), [emailService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/emailService.js), [notificationService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/notificationService.js)):**
   - Added `escapeHtml()` (`& < > " '`), `stripHeaderControlChars()` (`\r \n \0`), and standalone `sanitizeEmailUrl()` validating dynamic links independently of `escapeHtml()` (rejecting `javascript:`, `data:`, `vbscript:`, `file:`, malformed URLs, control chars, and non-HTTPS production links while permitting `http://localhost` only in non-production). Escaped URLs and dynamic names, titles, and messages across all HTML email templates.
2. **Account Enumeration Parity ([authController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/authController.js)):**
   - Unified `forgotPassword` responses (`FORGOT_PASSWORD_PUBLIC_RESPONSE`) so active, nonexistent, suspended, and cooldown-throttled emails return the exact same HTTP `200`, message, and `data: null` payload without revealing account or SMTP state.
3. **Reset Token Invalidation & Transactional Single-Use Consumption ([PasswordResetToken.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/PasswordResetToken.js), `authController.js`):**
   - Issuing a new reset token atomically invalidates prior unused tokens for the account (`invalidatedAt`). `resetPassword` wraps token consumption (`findOneAndUpdate({ usedAt: null, invalidatedAt: null, expiresAt: { $gt: now } })`) and `User.save()` (password update + `refreshTokens = []`) inside `runWithOptionalTransaction()` with standalone fallback compensation so failed DB saves never burn valid reset tokens.
4. **Keyed-HMAC Atomic Per-Email Cooldowns ([EmailCooldown.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/EmailCooldown.js), [cooldownService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/cooldownService.js), `.env.example`):**
   - Added `claimEmailCooldown` and `seedEmailCooldown` (`EMAIL_COOLDOWN_SECONDS`, default `60s`) keyed by `{ action, emailHash }` using **HMAC-SHA256** (`crypto.createHmac('sha256', env.COOKIE_SECRET)` on `email-cooldown:<normalizedEmail>`, failing safely if `COOKIE_SECRET` is unset in production; no plaintext emails persisted, TTL auto-cleanup). Blocks concurrent bypasses while keeping signup operational and returning `429` (`Retry-After`) only on authenticated `resendVerification`.
5. **SMTP Transport Hardening (`emailService.js`):**
   - Enforced bounded timeouts (`connectionTimeout: 10000`, `greetingTimeout: 10000`, `socketTimeout: 15000`), TLS (`secure: true` on port `465`, `requireTLS: true` + `TLSv1.2` on port `587`), production guards rejecting port `25` and `localhost` hosts, strict sender/recipient validation (`validateEmailAddressHeader`), preserved unconfigured fallback, and sanitized `sanitizeSmtpError()` scrubbing passwords, usernames, `env.EMAIL_HOST`, email addresses, `smtp://` URIs, IPs, `AUTH` tokens, and stack lines.
6. **`CLIENT_URL` Validation ([env.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/config/env.js)):**
   - Added `normalizeAndValidateClientUrl` and `getPrimaryClientUrl` normalizing trailing slashes consistently, permitting `http://localhost` only outside production, rejecting malformed or unsafe schemes, and enforcing HTTPS non-localhost `CLIENT_URL` in `validateSecurityEnv()` without printing env values.

#### Verification Results (Post-Edit)
- **Stage 1 Email Security Suite (`server/tests/emailSecurity.test.js`):** `6/6` tests passed offline using Nodemailer `jsonTransport` & mocked error transport (covering HTML escaping, `sanitizeEmailUrl`, HMAC cooldown keys, cooldown parity across states, transactional reset rollback on `user.save()` failure, `verifyEmail` replay/expiry, timeouts/TLS, and `EMAIL_HOST`/recipient redaction).
- **Full Backend Test Suite (`npm --workspace=server run test`):** `14/14` files passed, `66/66` tests passed.
- **Frontend Test Suite (`npm --workspace=client run test`):** `8/8` files passed, `24/24` tests passed (no client files modified in Stage 1; build unaffected).
- **Production Dependency Audits (`npm --workspace=server audit --omit=dev` & `npm --workspace=client audit --omit=dev`):** `0` vulnerabilities in both workspaces.
- **Remaining Stage 2+ Work / Limitations:** Reliable persistent retry queue / `EmailLog` + idempotency deduplication, responsive branded order/refund/support HTML templates, full controller event wiring (payments, webhooks, restaurant/delivery milestones, support replies, security alerts), and live SMTP delivery tests remain scheduled for Stage 2+.

---

## Phase 11 – Stage 2 Audit: Persistent Email Outbox & Delivery Engine (Audit Only)

> **Audit Scope:** Audit-only architecture and reliability review starting from Stage 1 commit `256ec7e`. Zero application files, dependencies, environment variables, or production data modified.

### 1. Existing Architecture Inspected
- **Email & Cooldown Layer:** [emailService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/emailService.js), [notificationService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/notificationService.js), [EmailCooldown.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/EmailCooldown.js), [cooldownService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/cooldownService.js), [html.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/utils/html.js).
- **Models & Controllers:** [User.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/User.js), [Notification.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/Notification.js), [PasswordResetToken.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/PasswordResetToken.js), [Order.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/Order.js), [Payment.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/Payment.js), [Restaurant.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/Restaurant.js), [DeliveryAssignment.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/DeliveryAssignment.js), [SupportTicket.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/SupportTicket.js), [authController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/authController.js), [orderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/orderController.js), [restaurantOrderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/restaurantOrderController.js), [paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js), [deliveryController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/deliveryController.js), [supportController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/supportController.js), [adminController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/adminController.js).
- **Infrastructure & Lifecycle:** [db.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/config/db.js) (`runWithOptionalTransaction`, `ensureSafeIndexes`), [env.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/config/env.js), [server.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/server.js) (`bootstrap`, `setupGracefulShutdown`), [app.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/app.js) (`/api/v1/health`), [sockets/index.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/sockets/index.js), [emailSecurity.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/emailSecurity.test.js), [services.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/services.test.js).

### 2. Current Reliability & Architectural Gaps
1. **Zero Durability / Lost Retries:** `notificationService.js` executes `sendEmail(...).catch(() => {})` as an ephemeral promise — any transient SMTP `4xx`/timeout permanently drops the email.
2. **Synchronous Blocking on Auth Routes:** `register`, `resendVerification`, and `forgotPassword` await `sendEmail()` inline inside request handlers (up to `35s` combined Nodemailer connect/greeting/socket timeout).
3. **No Event Deduplication (`dedupeKey`):** `Order` has `idempotencyKey` and `Payment` has `processedWebhookIds`, yet email dispatch has no cross-process deduplication key (`order_placed`, `payment_captured`, `refund_processed`, `statusVersion` transitions).
4. **Render Free-Tier Spin-Down Vulnerability:** Render's Free web service sleeps after 15 minutes of idle time and restarts on deploys; pure in-memory timers (`setTimeout`) lose pending retries across restarts.
5. **Sensitive Token Handling Boundary:** Auth verification and password reset links contain single-use secret tokens. Persisting raw tokens or verification/reset URLs inside an outbox collection would violate token confidentiality.

### 3. Proposed Data Model & Indexes (`server/src/models/EmailOutbox.js`)
- **Fields:**
  - `dedupeKey`: `String` (required, unique, trimmed — e.g. `order:placed:<orderId>:customer`, `payment:captured:<paymentId>`, `refund:processed:<refundId>`)
  - `templateKey`: `String` (required, indexed enum of supported non-secret email templates)
  - `recipientUserId`: `ObjectId` (`ref: 'User'`, default `null`, indexed)
  - `recipientEmail`: `String` (required, lowercase, trimmed — never logged to stdout; retained strictly until TTL cleanup)
  - `subject`: `String` (required, sanitized via `stripHeaderControlChars`, maxlength `200`)
  - `templateData`: `Mixed` (allowlisted minimal business fields such as `orderNumber`, `restaurantName`, `total`, `status`, `refundAmount`, `ticketNumber`, explicitly stripping `password`, `token`, `rawToken`, `resetUrl`, `verifyUrl`, `secret`, `signature`)
  - `status`: `String` (`enum: ['PENDING', 'PROCESSING', 'SENT', 'FAILED']`, default `'PENDING'`, indexed)
  - `attempts`: `Number` (default `0`, `min: 0`, `max: 3`)
  - `maxAttempts`: `Number` (default `3`)
  - `nextAttemptAt`: `Date` (default `Date.now`, indexed)
  - `lastAttemptAt`: `Date` (`default: null`)
  - `lockedAt`: `Date` (`default: null` — lock timestamp for crash recovery)
  - `workerId`: `String` (`default: ''`)
  - `sentAt`: `Date` (`default: null`)
  - `lastError`: `String` (`default: ''` — sanitized via `sanitizeSmtpError()`, never storing credentials, `EMAIL_HOST`, emails, IPs, or stack traces)
  - `providerMessageId`: `String` (`default: ''`)
  - `expiresAt`: `Date` (`default: null` — TTL expiration set when transitioning to `SENT` or `FAILED` e.g. `+30 days` to cap collection growth)
  - `timestamps: true` (`createdAt`, `updatedAt`)
- **Indexes:**
  - `{ dedupeKey: 1 }` (`unique: true`)
  - `{ status: 1, nextAttemptAt: 1, attempts: 1 }` (primary worker claim index)
  - `{ status: 1, lockedAt: 1 }` (stale `PROCESSING` lock recovery index)
  - `{ recipientUserId: 1, createdAt: -1 }` (audit / history lookup)
  - `{ expiresAt: 1 }` (`expireAfterSeconds: 0` TTL index)

### 4. Worker & Retry Design
- **Bounded Exponential Backoff (Max 3 Attempts):**
  - Attempt 1 (immediate worker tick) -> failure schedules `nextAttemptAt = now + 60s` (`attempts = 1`, `status = 'PENDING'`).
  - Attempt 2 -> failure schedules `nextAttemptAt = now + 300s` (`attempts = 2`, `status = 'PENDING'`).
  - Attempt 3 (`attempts >= maxAttempts`) -> terminal `status = 'FAILED'`, sets `expiresAt = now + 30d`, emits PII-free warning log (`{ jobId, templateKey, attempts, code }`), stops retrying.
- **Atomic Claiming Across Concurrent Workers:**
  - Worker claims the next ready job using atomic `EmailOutbox.findOneAndUpdate({ status: 'PENDING', nextAttemptAt: { $lte: now }, attempts: { $lt: 3 } }, { $set: { status: 'PROCESSING', lockedAt: now, workerId, lastAttemptAt: now }, $inc: { attempts: 1 } }, { sort: { nextAttemptAt: 1, createdAt: 1 }, new: true })`. MongoDB document-level write locks guarantee only one worker claims and dispatches any job.
- **Stale `PROCESSING` Recovery (Server Crash / Render Sleep Recovery):**
  - On `bootstrap()` startup **and** prior to each worker batch, stale locks (`status: 'PROCESSING'`, `lockedAt <= now - 120_000`, well above `10s+10s+15s` Nodemailer timeouts) are atomically reset to `PENDING` (`lockedAt: null`, `nextAttemptAt: now`) when `attempts < maxAttempts`, or transitioned to `FAILED` if `attempts >= maxAttempts`.
- **SMTP Unconfigured Behaviour:**
  - When `!isEmailConfigured()`, `enqueueEmail()` returns `{ queued: false, configured: false }` cleanly without growing a backlog of dead `FAILED` rows. If pre-existing `PENDING` jobs exist while SMTP becomes unconfigured, the worker pauses and returns without burning retry `attempts`.
- **Execution & Shutdown Lifecycle ([server.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/server.js)):**
  - Register `EmailOutbox` in `ensureSafeIndexes()`.
  - Trigger non-blocking immediate kick (`setImmediate` / uncaught-safe async call) when jobs are enqueued, backed by a re-entrancy-guarded `15s` interval poller (`.unref()`).
  - Clear worker interval and wait for active in-flight dispatch inside `setupGracefulShutdown()` before disconnecting MongoDB.

### 5. Non-Blocking Integration Points
- **Strict Post-Commit Rule:** All transactional controllers ([orderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/orderController.js), [restaurantOrderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/restaurantOrderController.js), [paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js), [deliveryController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/deliveryController.js), [adminController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/adminController.js)) enqueue notifications **only after** `runWithOptionalTransaction()` commits, wrapped in non-throwing handlers so **neither outbox DB failures nor SMTP failures** can reject order placement, payment verification, Razorpay webhooks, or status transitions.
- **`notificationService.js` Integration:** Preserve existing DB `Notification` creation and Socket.IO `NOTIFICATION_NEW` emission cleanly; replace direct fire-and-forget `sendEmail(...).catch(() => {})` with `enqueueEmail(...)` keyed by explicit `dedupeKey` when provided.
- **Auth Token Boundary:** Registration verification and password-reset links contain single-use secrets (`rawToken`); **never store raw tokens or secret reset/verification URLs in `EmailOutbox`**. Keep auth emails ephemeral (optional fast non-blocking dispatch or audit status log with `templateData: {}` only).
- **Paid vs Unpaid Orders:** Ensure customer/restaurant order confirmation emails on `RAZORPAY` orders trigger upon payment capture (`verifyPayment` / `payment.captured` webhook) rather than unconfirmed `PENDING` payment placement.

### 6. Security Considerations
- **No PII or Secrets in Logs:** Worker & `notificationService` structured logs emit only `{ jobId, templateKey, status, attempts, code }` — never `recipientEmail`, `EMAIL_*` secrets, `EMAIL_HOST`, tokens, or HTML bodies.
- **Idempotency & Concurrency:** `dedupeKey` unique index handles `11000` duplicates silently as `{ duplicate: true }`; atomic `findOneAndUpdate` prevents double-sending across instances; `attempts >= maxAttempts` caps retry storms cleanly.
- **Queue Growth & Retention:** 30-day TTL on `expiresAt` (`SENT`/`FAILED`) keeps MongoDB storage bounded; batch limits (`limit = 10`) prevent event-loop saturation on Render wakeups.
- **Validation & Rate Limiting:** Existing IP + HMAC per-email cooldowns (`EmailCooldown`) remain active; `EmailOutbox` queries are never exposed publicly.

### 7. Stage 2 Testing Plan (100% Offline, No Real SMTP)
1. Successful enqueue -> `PENDING` -> `PROCESSING` -> `SENT` (`sentAt` & `providerMessageId` populated).
2. Transient SMTP failure triggers exponential backoff retry (`nextAttemptAt` increases cleanly, `lastError` sanitized) and succeeds on retry.
3. Maximum retry exhaustion (`3` failures) marks terminal `FAILED`, stops retrying, and sets `expiresAt`.
4. Duplicate `dedupeKey` submissions insert once (`11000` handled gracefully) and send strictly `1` email.
5. Concurrent workers claiming the same pending job (`Promise.all`) result in strictly `1` worker acquiring lock and `1` email sent.
6. Stale `PROCESSING` job recovery resets timed-out locks cleanly on worker recovery / startup (`attempts < 3` -> `PENDING`; `attempts >= 3` -> `FAILED`).
7. SMTP unconfigured (`!isEmailConfigured()`) skips enqueuing / pauses retries cleanly without failing business APIs or exhausting attempts.
8. Outbox database failure isolation (`EmailOutbox.create` mocked error) still returns success on order creation, payment verification, and status transitions with in-app/Socket intact.
9. Server restart recovery simulates leftover `PENDING` and stale `PROCESSING` jobs picked up cleanly by fresh worker boot.
10. Non-blocking dispatch confirms slow/hanging SMTP does not block `POST /api/v1/orders` or `POST /api/v1/payments/verify`.

### 8. Ordered Implementation Stages (Stage 2 Breakdown)
- **Step 1:** Create `EmailOutbox.js` model + indexes and register in `server.js` `ensureSafeIndexes()`.
- **Step 2:** Implement `emailOutboxService.js` (`enqueueEmail`, `renderOutboxEmail`, `claimNextEmailJob`, `recoverStaleProcessingJobs`, `processOutboxBatch`, `startEmailWorker`, `stopEmailWorker`) with allowlisted non-secret `templateData` validation + `EmailOutbox` test/retry support.
- **Step 3:** Refactor `notificationService.js` to route `emailTo` through `enqueueEmail()` (with backward-compatible non-throwing fallback), and wire `bootstrap()` / `setupGracefulShutdown()` in `server.js`.
- **Step 4:** Wire `dedupeKey` & `emailTo` safely on post-commit business events (COD/captured order confirmation, payment capture/failure/webhooks, restaurant/delivery status milestones, refunds, support updates, admin/security notifications) without breaking existing tests.
- **Step 5:** Implement comprehensive offline Vitest suite covering all 10 scenarios above, verify full backend/frontend suites & audits, and run security review.

### 9. Risks & Unresolved Decisions
- **Render Free-Tier Sleep Windows:** Because Render Free sleeps after 15 minutes of inactivity, queued retries (`+1m`, `+5m`) are persisted safely in MongoDB Atlas and will execute immediately once any incoming request or health check wakes Render, rather than relying solely on in-process timers.
- **Auth Verification/Reset Non-Persistence Tradeoff:** To strictly uphold zero raw-token persistence in logs/outbox, Stage 2 will keep auth reset/verification token delivery non-persisted (fast dispatch / non-blocking auth response) rather than storing raw tokens in `EmailOutbox`.
- **Unpaid Razorpay Confirmation Policy:** Confirm before wiring `orderController.js` whether customer `ORDER_CONFIRMATION` emails for `RAZORPAY` orders should wait strictly for `PAID` confirmation (recommended to prevent premature emails for dismissed checkouts).

---

### Phase 11 Stage 2 Implementation & Verification Results (2026-12-08)

> **Stage 2 Status:** **COMPLETE (Local Verification Passed — Uncommitted, Pending Review)**  
> **SMTP & Encryption Keys Status:** **Unconfigured** (`EMAIL_HOST`, `EMAIL_USER`, `EMAIL_PASSWORD`, and `EMAIL_OUTBOX_ENCRYPTION_KEY` remain unset; zero real emails sent).

#### Implemented Architecture
1. **Persistent Outbox Model ([EmailOutbox.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/EmailOutbox.js)):**
   - Stores `dedupeKey` (unique), `templateKey`, `recipientUserId`, `recipientEmail`, `recipientName`, sanitized `subject`, allowlisted secret-free `templateData`, `encryptedPayload` (`aes-256-gcm` envelope), `status` (`PENDING`, `PROCESSING`, `SENT`, `FAILED`), `attempts`, `maxAttempts` (`3`), `nextAttemptAt`, `lastAttemptAt`, `lockedAt`, `workerId`, `sentAt`, sanitized `lastError`, `providerMessageId`, `expiresAt`, and timestamps.
   - **Indexes & Retention:** Unique `{ dedupeKey: 1 }`, worker claim `{ status: 1, nextAttemptAt: 1, createdAt: 1 }`, stale lease recovery `{ status: 1, lockedAt: 1 }`, `{ recipientUserId: 1, createdAt: -1 }`, and partial TTL `{ expiresAt: 1 }` (`expireAfterSeconds: 0`, `partialFilterExpression: { expiresAt: { $type: 'date' } }`). `expiresAt` (+30 days) is **only** populated on terminal `SENT`/`FAILED` transitions so `PENDING` and `PROCESSING` jobs never TTL-expire.
2. **AES-256-GCM Payload Encryption ([cryptoBox.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/utils/cryptoBox.js), [env.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/config/env.js), [.env.example](file:///d:/Full%20Stack%20Projects/Project%201/.env.example)):**
   - Dedicated `EMAIL_OUTBOX_ENCRYPTION_KEY` (32-byte hex or base64 with at least 8 distinct byte values, never auto-generated in production) validated **independently of SMTP configuration** at startup via `validateSecurityEnv()` and `startEmailWorker()` (required unconditionally in production whether SMTP is configured or not, and format/entropy-validated whenever provided in any environment).
   - Verification and password-reset tokens are encrypted via AES-256-GCM (random 12-byte IV, AAD `'foodweb-email-outbox-v1'`, 16-byte auth tag) before persistence, decrypted strictly in memory immediately prior to dispatch (enforcing exact 12-byte IV, exact 16-byte auth tag, `authTagLength: 16`, malformed envelope rejection, and non-leaking generic decryption errors; never logged), and cleared (`encryptedPayload: null`) on `SENT` delivery or terminal `FAILED` exhaustion. Missing, invalid, or weak encryption keys fail sensitive-email enqueueing safely without plaintext fallback (`persisted: false, queued: false`), while ordinary non-sensitive email jobs remain queueable without the key (staying `PENDING` when SMTP is unconfigured).
3. **Worker, Retries & Crash Recovery ([emailOutboxService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/emailOutboxService.js), [server.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/server.js)):**
   - **Atomic Claims, Lease Fencing & Backoff:** `claimNextPendingEmailJob()` uses atomic `findOneAndUpdate` across instances, retrying failures up to `3` attempts with `1m` and `5m` delays before transitioning to terminal `FAILED`. All outcome writes in `deliverClaimedEmailJob()` (`SENT`, `FAILED`, retry/`PENDING`, and unconfigured reverts) are fenced via `applyFencedJobUpdate()` on `{ _id, status: 'PROCESSING', workerId }` so an expired worker cannot overwrite a newer worker's state.
   - **Crash & Lease Recovery:** `recoverStaleProcessingJobs()` resets stale `PROCESSING` leases (`lockedAt <= now - 120s`) on `bootstrap()` and each worker batch.
   - **Unconfigured SMTP Safety:** Jobs queued while `!isEmailConfigured()` remain safely `PENDING` (`attempts: 0`, `expiresAt: null`) and deliver automatically once SMTP is configured.
   - **At-Least-Once Semantics:** Delivery is **at-least-once** (not exactly-once); a process crash occurring after SMTP acceptance but before `SENT` persistence in MongoDB can trigger a duplicate delivery after stale-lease recovery.
   - **Lifecycle:** `startEmailWorker()` runs startup recovery, non-blocking immediate wake-ups, and a `15s` `.unref()` poller; `stopEmailWorker()` drains in-flight work cleanly inside `setupGracefulShutdown()`.
4. **Non-Blocking Integration Points ([notificationService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/notificationService.js), [orderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/orderController.js), [authController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/authController.js), [emailService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/emailService.js)):**
   - Order placement commits before `createNotification` + `enqueueEmail` (`dedupeKey: order_placed:<orderId>:customer`). Outbox DB errors or slow/failing SMTP never abort orders, payments, or status transitions and are logged safely without PII/secrets.
   - Registration and resend verification report accurate `emailVerificationQueued` / `emailQueued` flags reflecting true DB persistence (and `register` skips `seedEmailCooldown` if enqueue fails); `forgotPassword` retains Stage 1 anti-enumeration parity.

#### Verification Results (Post-Edit)
- **Stage 2 Outbox Test Suite ([emailOutbox.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/emailOutbox.test.js)):** `7/7` multi-scenario integration test groups passed (`15/15` core outbox scenarios plus decoupled key-validation/no-plaintext-fallback, `workerId`/`PROCESSING` lease-fencing across `SENT`/`RETRY`/`FAILED`, and strict AES-GCM IV/authTag/tampered-ciphertext rejection tests).
- **Stage 1 Email Security Suite ([emailSecurity.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/emailSecurity.test.js)):** `6/6` passed.
- **Full Backend Test Suite (`npm --workspace=server run test`):** `15/15` files passed, `73/73` tests passed.
- **Full Frontend Test Suite (`npm --workspace=client run test`):** `8/8` files passed, `24/24` tests passed.
- **Builds & Syntax Verification:** `node --check` passed on all `server/src/**/*.js` files (backend uses Node ESM with no bundle step); `npm --workspace=client run build` (`vite build`) succeeded cleanly (`✓ built in 9.74s`).
- **Production Dependency Audits (`npm --workspace=server audit --omit=dev` & `npm --workspace=client audit --omit=dev`):** `0` vulnerabilities in both workspaces.
- **Known Limitations:** Delivery guarantees remain at-least-once across mid-SMTP-commit crashes; Render Free spin-down pauses polling until the next HTTP/health wake-up (queued jobs persist safely in MongoDB Atlas across sleeps); rich Stage 3 templates and additional lifecycle triggers (payment capture/webhooks, restaurant/delivery milestones, refunds, support tickets, security alerts) await Stage 3 approval.

---

### Phase 11 Stage 3A Implementation & Verification Results (2026-12-08)

> **Stage 3A Status:** **COMPLETE (Branded Template System Only — Uncommitted, Pending Review)**  
> **Scope Boundary:** Implements the shared branded HTML/plain-text email template system for all `11` `EMAIL_TEMPLATE_KEYS` without connecting new controller notification events yet. No new dependencies, no SMTP/encryption secrets configured, and zero real emails sent.

#### Implemented Architecture
1. **Shared Branded Email Template System ([emailTemplates.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/emailTemplates.js)):**
   - Implemented `renderBrandedEmailLayout()` using responsive `role="presentation"` tables (`600px` max card width), inline CSS, hidden preheader text, typographic `FoodWeb` header (`#FFF4E8` cream + `#F15A24` primary accent without invented logo URLs), status badges (`#16A34A` success, `#DC2626` danger, `#FFF4E8`/`#D94312` primary), escaped key-value summary tables (omitting undefined/empty fields cleanly), `#F15A24`/`#D94312` CTA buttons with fallback URLs, footer (`FoodWeb Technologies` without invented physical addresses/contacts), and structured plain-text alternatives.
   - Implemented dedicated renderers for all `11` template keys: `VERIFY_EMAIL`, `PASSWORD_RESET`, `ACCOUNT_SECURITY`, `ORDER_CONFIRMATION`, `RESTAURANT_NEW_ORDER`, `ORDER_STATUS_UPDATE`, `PAYMENT_UPDATE`, `REFUND_UPDATE`, `PARTNER_APPROVAL`, `SUPPORT_UPDATE`, and `GENERIC_NOTIFICATION`.
   - Enforced `escapeHtml()` on every dynamic HTML field, `stripHeaderControlChars()` on subjects, and `resolveSafeEmailCtaUrl()` + `sanitizeEmailUrl()` on CTA links (blocking unsafe schemes and external/non-origin URLs).
2. **Existing Service Integration ([emailService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/emailService.js), [emailOutboxService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/emailOutboxService.js)):**
   - Refactored `renderVerificationEmail()` and `renderPasswordResetEmail()` to delegate to `renderEmailTemplate()` while preserving exported signatures and Stage 1 compatibility.
   - Expanded `ALLOWED_TEMPLATE_DATA_KEYS` via `TEMPLATE_DATA_RULES` with strict type/range/length validation (`eventType`, `approvalStatus`, `accountStatus`, `ticketStatus`, `ctaPath`, `ctaLabel` alongside existing order/payment/refund/support fields) and updated `buildRenderableEmail()` to dispatch all `11` templates cleanly while keeping Stage 2 AES-256-GCM payload encryption, deduplication, and lease-fenced worker behavior intact.

#### Verification Results (Post-Edit)
- **Stage 3A Template Test Suite ([emailTemplatesAndCoverage.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/emailTemplatesAndCoverage.test.js)):** `4/4` test groups passed (`11/11` templates rendered & dispatched via mocked SMTP with palette colors, table layout, plain-text fallback, auth renderer parity, sparse field handling, XSS escaping, header injection stripping, allowlist type/length validation, unsafe CTA URL rejection, and clean outbox failure isolation).
- **Stage 1 & Stage 2 Regression Suites:** [emailSecurity.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/emailSecurity.test.js) (`6/6` passed), [emailOutbox.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/emailOutbox.test.js) (`7/7` passed).
- **Full Backend Test Suite (`npm --workspace=server run test -- --maxWorkers=2`):** `16/16` files passed, `77/77` tests passed *(mitigating 16-way concurrent `MongoMemoryServer` CPU contention on `tests/customerOrdering.test.js:556`)*.
- **Full Frontend Test Suite (`npm --workspace=client run test`):** `8/8` files passed, `24/24` tests passed.
- **Builds & Syntax Verification:** `node --check` passed on all `server/src/**/*.js` files; `npm --workspace=client run build` (`vite build`) succeeded cleanly (`✓ built in 14.28s`).
- **Production Dependency Audits (`npm --workspace=server audit --omit=dev` & `npm --workspace=client audit --omit=dev`):** `0` vulnerabilities in both workspaces.
- **Next Stage Pending:** Controller/notification event wiring for Stage 3B (`RESTAURANT_NEW_ORDER`, `ORDER_STATUS_UPDATE`, `PAYMENT_UPDATE`, `REFUND_UPDATE`, `PARTNER_APPROVAL`, `SUPPORT_UPDATE`, `ACCOUNT_SECURITY`) awaits Stage 3A approval.

---

## Phase 11 – Stage 3B Audit: Email Event Wiring & Coverage (Audit Only)

> **Audit Scope:** Read-only code audit starting from Stage 3A commit `dac0509d428141c5d05e733d02a6c0a3d2a497cd`. Zero application code, tests, dependencies, or environment configurations were modified.

### 1. Verdict
- **Current Stage 3B Event-Wiring Status:** **FAIL (Not Yet Implemented — Expected Before Stage 3B Wiring)**  
  Only `3` of `11` `EMAIL_TEMPLATE_KEYS` (`VERIFY_EMAIL`, `PASSWORD_RESET`, and customer-only `ORDER_CONFIRMATION`) are currently enqueued. `8` dedicated Stage 3A template keys (`RESTAURANT_NEW_ORDER`, `ORDER_STATUS_UPDATE`, `PAYMENT_UPDATE`, `REFUND_UPDATE`, `PARTNER_APPROVAL`, `SUPPORT_UPDATE`, `ACCOUNT_SECURITY`, plus explicit non-generic events) remain unwired across order, delivery, payment/refund webhook, partner onboarding, support ticket, and account security endpoints.
- **Readiness to Implement Stage 3B:** **PASS (Subject to fixing [notificationService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/notificationService.js) error-isolation and `orderId`/`ctaPath` forwarding first).** No controller invokes Nodemailer/SMTP directly; all existing email calls route through the Stage 2 encrypted `EmailOutbox`.

---

### 2. Complete Event Coverage Matrix

Verified directly in [authController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/authController.js), [orderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/orderController.js), [restaurantOrderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/restaurantOrderController.js), [deliveryController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/deliveryController.js), [paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js), [adminController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/adminController.js), [supportController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/supportController.js), [userController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/userController.js), [restaurantController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/restaurantController.js), and [notificationService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/notificationService.js).

| Event & Source | In-App Notif | Email Enqueued | Template Used (`EMAIL_TEMPLATE_KEYS`) | Post-Commit | Dedupe Key Present | Recipient & Privacy Safe | Isolated Failure |
|---|---|---|---|---|---|---|---|
| `register` ([authController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/authController.js#L110-L121)) | No | Yes | `VERIFY_EMAIL` | Yes | `verify_email:<userId>:initial` | Yes (`user.email`) | Yes (`enqueueEmail` returns flag) |
| `resendVerification` ([authController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/authController.js#L422-L430)) | No | Yes | `VERIFY_EMAIL` | Yes | `verify_email:<userId>:<hash16>` | Yes (`user.email`) | Yes (token saved prior; flag returned) |
| `forgotPassword` ([authController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/authController.js#L492-L500)) | No | Yes | `PASSWORD_RESET` | Yes | `password_reset:<userId>:<hash16>` | Yes (`user.email`, anti-enum) | Yes (`try/catch` + `enqueueEmail`) |
| `changePassword` / `resetPassword` ([authController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/authController.js#L318-L351), `L527-L585`) | No | **No** | *Missing:* `ACCOUNT_SECURITY` | — | Missing | Target: `user.email` (no secrets) | — |
| `createOrder` Customer ([orderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/orderController.js#L337-L355)) | Yes | Yes | `ORDER_CONFIRMATION` | Yes | `order_placed:<orderId>:customer` | Yes (`req.user.email`) | Partial (`Notification.create` unguarded) |
| `createOrder` Restaurant ([orderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/orderController.js#L356-L363)) | Yes | **No** | *Missing:* `RESTAURANT_NEW_ORDER` | Yes | Missing | Owner lookup needed; zero cust PII | Partial (`Notification.create` unguarded) |
| `cancelOrder` ([orderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/orderController.js#L534-L542)) | Yes (Rest.) | **No** | *Missing:* `ORDER_STATUS_UPDATE` | Yes | Missing | Customer & Restaurant owner | — |
| `acceptOrder` ([restaurantOrderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/restaurantOrderController.js#L130-L137)) | Yes (Cust.) | **No** *(Opt.)* | `ORDER_STATUS_UPDATE` *(if wired)* | Yes | — | Customer | — |
| `rejectOrder` ([restaurantOrderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/restaurantOrderController.js#L216-L223)) | Yes (Cust.) | **No** | *Missing:* `ORDER_STATUS_UPDATE` | Yes | Missing | Customer lookup (`order.customerId`) | — |
| `PREPARING` / `READY_FOR_PICKUP` ([restaurantOrderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/restaurantOrderController.js#L315-L340)) | `PREPARING` only | **No** *(Opt.)* | In-app + Socket primary | Yes | — | Keep out of email to prevent noise | — |
| `acceptAssignment` / `PICKED_UP` / `OUT_FOR_DELIVERY` ([deliveryController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/deliveryController.js#L282-L289), `L760-L779`) | Yes (Cust.) | **No** *(Opt.)* | In-app + Socket primary | Yes | — | Keep `OPEN` offers Socket-only | — |
| `DELIVERED` ([deliveryController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/deliveryController.js#L780-L794)) | Yes (Cust.) | **No** | *Missing:* `ORDER_STATUS_UPDATE` | Yes | Missing | Customer (`order.customerId`) | — |
| `reportDeliveryIssue` ([deliveryController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/deliveryController.js#L447-L455)) | Yes (Rest.) | **No** *(Opt.)* | In-app primary | Yes | — | Restaurant owner | — |
| `failDelivery` ([deliveryController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/deliveryController.js#L564-L582)) | Yes (Cust.+Rest.) | **No** | *Missing:* `ORDER_STATUS_UPDATE` | Yes | Missing | Customer & Restaurant owner | — |
| `verifyPayment` success ([paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js#L390-L397)) | Yes | **No** | *Missing:* `PAYMENT_UPDATE` | Yes | Missing | `req.user.email` | — |
| `verifyPayment` sig failure ([paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js#L284-L321)) | **No** | **No** | *Missing:* `PAYMENT_UPDATE` | Yes | Missing | `req.user.email` | — |
| Webhook `payment.captured` ([paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js#L432-L577)) | **No** | **No** | *Missing:* `PAYMENT_UPDATE` | Yes | Missing | Customer lookup (`currentOrder.customerId`) | — |
| Webhook `payment.failed` ([paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js#L578-L627)) | **No** | **No** | *Missing:* `PAYMENT_UPDATE` | Yes | Missing | Customer lookup (`currentOrder.customerId`) | — |
| `requestCustomerRefund` ([paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js#L832-L922)) | **No** | **No** | *Missing:* `REFUND_UPDATE` | Yes | Missing | `req.user.email` | — |
| `processRefund` `APPROVE_PROCESS` / `REJECT` ([paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js#L977-L1029), `L1228-L1235`) | `APPROVE` only | **No** | *Missing:* `REFUND_UPDATE` | Yes | Missing | Customer lookup (`order.customerId`) | — |
| Webhooks `refund.processed` / `refund.failed` ([paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js#L629-L827)) | **No** | **No** | *Missing:* `REFUND_UPDATE` | Yes | Missing | Customer lookup (`currentOrder.customerId`) | — |
| `approveRestaurant` / `suspendRestaurant` ([adminController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/adminController.js#L290-L354)) | `approve` only | **No** | *Missing:* `PARTNER_APPROVAL` | Yes | Missing | Restaurant owner (`restaurant.ownerId`) | — |
| `updateDeliveryPartnerApproval` ([adminController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/adminController.js#L376-L424)) | Yes | **No** | *Missing:* `PARTNER_APPROVAL` | Yes | Missing | Delivery partner (`partner.email`, no KYC) | — |
| `updateUserStatus` / `updateAdminOrderStatus` ([adminController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/adminController.js#L246-L276), `L522-L529`) | `OrderStatus` only | **No** | *Missing:* `ACCOUNT_SECURITY` / `ORDER_STATUS_UPDATE` | Yes | Missing | User / Customer | — |
| Support tickets (`createTicket`, `replyToTicket`, `updateAdminTicket`, [supportController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/supportController.js#L44-L135), [adminController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/adminController.js#L635-L657)) | **No** | **No** | *Missing:* `SUPPORT_UPDATE` | Yes | Missing | Ticket owner (`ticket.userId` lookup) | — |

---

### 3. Security, Privacy, Reliability & Deduplication Findings

1. **Direct SMTP & Encryption Check (PASS):** Confirmed across all files in `server/src/controllers/` that **zero controllers** call `sendEmail()`, `sendVerificationEmail()`, or `sendPasswordResetEmail()` directly; `emailOutboxService.js` is the sole dispatch boundary. SMTP-unconfigured (`PENDING` retention) and outbox DB failure isolation behave safely.
2. **Error Isolation Gap in [notificationService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/notificationService.js#L20-L67) (Medium):** While `enqueueEmail()` is wrapped in `try/catch` (`L36-L66`), `Notification.create()` (`L20`) is unguarded and awaited by post-commit controller code. Wrapping `Notification.create()` (or isolating in-app + outbox dispatch cleanly) ensures a notification/email failure can never reject an already-committed order, payment, webhook, or refund request.
3. **`orderId` / `ctaPath` / `dedupeKey` Forwarding Gap in [notificationService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/notificationService.js#L33-L51) (Medium):** `createNotification()` forwards `relatedOrderId` (dropped by `TEMPLATE_DATA_RULES`) instead of mapping `orderId` and `ctaPath: relatedUrl`, and falls back to ``notif:${notification._id}`` if `dedupeKey` is omitted—which would defeat deduplication on webhook/status retries. Explicit `dedupeKey` should be required whenever `emailTo` is supplied, and `orderId` + `ctaPath` mapped automatically.
4. **Recipient Resolution & Customer PII Protection (Medium):**
   - `Restaurant.email` defaults to `''` ([Restaurant.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/Restaurant.js#L53-L58)), whereas `User.email` is always required ([User.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/User.js#L57-L64)). Restaurant emails should resolve `User.findById(restaurant.ownerId).select('name email accountStatus')` with optional fallback to `restaurant.email`.
   - `RESTAURANT_NEW_ORDER` and restaurant-side `ORDER_STATUS_UPDATE` must omit customer email, phone, and home street address.
   - `PARTNER_APPROVAL` and `ACCOUNT_SECURITY` must omit KYC document links, license/Aadhar numbers, passwords, and tokens.
5. **Webhook & Partial Refund Deduplication Rules (High Priority for Implementation):**
   - Payment capture happens via both `verifyPayment` and Razorpay `payment.captured` webhook; both must share `dedupeKey: payment_captured:<orderId>`.
   - Payment failure must key per attempt (`payment_failed:<paymentId>:<attemptTag>` or `payment_failed:<paymentId>` for final webhook).
   - Partial refunds can occur multiple times per order/refund; dedupe keys must use `refund_processed:<refundId>:<partialIndexOrProviderId>` (while `refund.processed` webhooks skip if already processed by `processRefund`), rather than `refund_processed:<orderId>`.
   - Partner status and support replies must include change timestamps or message `_id`s (`partner_status:<entityType>:<entityId>:<status>:<ms>`, `support_reply:<ticketId>:<messageId>`) so legitimate re-approvals or multi-reply threads are not dropped while duplicate retries remain blocked.

---

### 4. Prioritized Implementation Plan (Stage 3B)

1. **Harden [notificationService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/notificationService.js):** Isolate `Notification.create()` / `emitToUser()` against failures when non-blocking, map `orderId` and `ctaPath: relatedUrl` safely, add a helper for resolving `{ email, name }` safely from `User` (supporting `restaurant.ownerId`), and keep `dedupeKey` deterministic per domain event.
2. **Tier 1 – Essential Customer & Operations Emails:**
   - [orderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/orderController.js): Wire `RESTAURANT_NEW_ORDER` (`order_placed:<orderId>:restaurant`) and `cancelOrder` (`order_status:<orderId>:CANCELLED:customer` + `:restaurant`).
   - [restaurantOrderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/restaurantOrderController.js): Wire `rejectOrder` (`order_status:<orderId>:RESTAURANT_REJECTED`).
   - [deliveryController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/deliveryController.js): Wire `DELIVERED` (`order_status:<orderId>:DELIVERED`) and `failDelivery` (`order_status:<orderId>:DELIVERY_FAILED:customer` + `:restaurant`).
   - [paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js): Wire `PAYMENT_UPDATE` on `verifyPayment` (success/sig-fail) & webhooks (`payment.captured`, `payment.failed`); wire `REFUND_UPDATE` on `requestCustomerRefund`, `processRefund` (`APPROVE_PROCESS` & `REJECT`), `refund.processed`, and `refund.failed`.
   - [adminController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/adminController.js): Wire `PARTNER_APPROVAL` on `approveRestaurant`, `suspendRestaurant`, and `updateDeliveryPartnerApproval`; wire `ORDER_STATUS_UPDATE` on `updateAdminOrderStatus`.
   - [supportController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/supportController.js) & [adminController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/adminController.js): Wire `SUPPORT_UPDATE` on `createTicket`, `replyToTicket` (admin replies to ticket owner), and `updateAdminTicket`.
   - [authController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/authController.js) & [adminController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/adminController.js): Wire `ACCOUNT_SECURITY` on `changePassword`, `resetPassword`, and `updateUserStatus`.
3. **Keep High-Frequency Operational Steps In-App / Socket Only:** `acceptOrder`, `PREPARING`, `READY_FOR_PICKUP`, `OPEN` rider assignment broadcasts, `acceptAssignment`, `PICKED_UP`, and `reportDeliveryIssue` remain Socket/in-app only unless explicitly requested later.

### 5. Tests Required for Stage 3B Implementation
- Extend [emailTemplatesAndCoverage.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/emailTemplatesAndCoverage.test.js) with controller-level integration tests verifying:
  - Order creation sends both `ORDER_CONFIRMATION` (customer) and `RESTAURANT_NEW_ORDER` (restaurant owner, zero customer PII).
  - Order cancellation, restaurant rejection, delivery completion (`DELIVERED`), delivery failure, and admin order override enqueue `ORDER_STATUS_UPDATE`.
  - Payment verify + `payment.captured` webhook deduplicate strictly to `1` email; `payment.failed` sends `PAYMENT_UPDATE` failure notice.
  - Refund request, `processRefund` approve/reject, partial refund #1 + #2, and `refund.processed`/`refund.failed` webhooks enqueue `REFUND_UPDATE` accurately without duplicating.
  - Restaurant approval/rejection/suspension & delivery partner approval/rejection/suspension enqueue `PARTNER_APPROVAL` with zero KYC document URLs or IDs.
  - Support ticket creation + admin reply (`updateAdminTicket` / `replyToTicket`) enqueue `SUPPORT_UPDATE` cleanly.
  - `changePassword`, `resetPassword`, and `updateUserStatus` enqueue `ACCOUNT_SECURITY` with zero passwords/tokens.
  - Simulated `EmailOutbox.create` and `Notification.create` outages never abort committed order, payment, webhook, refund, or approval endpoints.
  - Full backend, frontend, build, and production dependency audit regression checks.

---

### Phase 11 Stage 3B Implementation & Verification Results (2026-12-08)

> **Stage 3B Status:** **COMPLETE (Full Email Event Wiring Implemented & Verified — Uncommitted, Pending Review)**  
> **Safety Status:** All `11` `EMAIL_TEMPLATE_KEYS` wired solely through encrypted `EmailOutbox` post-commit; zero direct SMTP calls in controllers; zero SMTP/encryption secrets configured; zero real emails sent; `client/.gitignore` preserved untouched.

#### Implemented Architecture
1. **Hardened Notification & Recipient Resolution ([notificationService.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/notificationService.js)):**
   - Isolated `Notification.create()` + `emitToUser()` inside an independent `try/catch` from `enqueueEmail()` so in-app DB errors never fail already-committed orders/payments/refunds and never block outbox queueing.
   - Mapped `relatedOrderId` -> `orderId` and `relatedUrl` -> `ctaPath` automatically in `templateData` (fixing CTA routing alongside updated `/contact` support routes in [emailTemplates.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/services/emailTemplates.js#L597)) while supporting explicit deterministic `dedupeKey`s.
   - Added `resolveUserRecipient()` and `resolveRestaurantOwnerRecipient()` (resolving restaurant owner email via `User(restaurant.ownerId)` with safe fallback).
2. **Wired Event Coverage Across Controllers:**
   - **`RESTAURANT_NEW_ORDER` ([orderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/orderController.js)):** Post-commit customer + restaurant owner notifications (`order_placed:<orderId>:customer` / `:restaurant`), omitting customer email, phone, and home street address from restaurant payloads.
   - **`ORDER_STATUS_UPDATE` ([orderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/orderController.js), [restaurantOrderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/restaurantOrderController.js), [deliveryController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/deliveryController.js), [adminController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/adminController.js)):** Wired customer cancellation (customer + restaurant), restaurant rejection (customer), delivery completion `DELIVERED` (customer), delivery failure `failDelivery` (customer + restaurant, zero customer PII), and admin order overrides, using atomic transition guards + `order_status:<orderId>:<STATUS>[:role]` dedupe keys.
   - **`PAYMENT_UPDATE` ([paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js)):** Wired `verifyPayment` success, `verifyPayment` invalid signature failure, webhook `payment.captured` (including late capture after order closure), and webhook `payment.failed`, sharing `payment_captured:<orderId>` across verify + webhook and `payment_failed:<paymentId>` across failure paths.
   - **`REFUND_UPDATE` ([paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js)):** Wired `requestCustomerRefund`, `processRefund` (`APPROVE_PROCESS` & `REJECT`), webhook `refund.processed`, and webhook `refund.failed` using per-refund keys (`refund_processed:<providerRefundId>` or `refund_processed:<refundId>:part:<N>`) so partial/multiple refunds send cleanly while duplicate webhooks are suppressed.
   - **`PARTNER_APPROVAL` ([adminController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/adminController.js)):** Wired `approveRestaurant` (`APPROVED`/`REJECTED`), `suspendRestaurant`, and `updateDeliveryPartnerApproval` without leaking KYC docs, license numbers, or Aadhar/ID values.
   - **`SUPPORT_UPDATE` ([supportController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/supportController.js), [adminController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/adminController.js)):** Wired `createTicket`, `replyToTicket` (admin replies to owner / owner replies to assigned admin), and `updateAdminTicket`, keyed by `support_created:<ticketId>`, `support_reply:<ticketId>:<messageId>`, and `support_status:<ticketId>:<status>:<ms>`.
   - **`ACCOUNT_SECURITY` ([authController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/authController.js), [adminController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/adminController.js)):** Wired `changePassword`, `resetPassword` completion, and `updateUserStatus` (`SUSPENDED`/status changes) with zero passwords or reset tokens included.

#### Security Review Fixes Applied (2026-12-09)
- **Fix 1 — Password-Reset Audit Logging ([authController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/authController.js)):** Restored `actorId: user._id`, `actorRole: user.role`, and `action: 'PASSWORD_RESET_COMPLETED'` in `resetPassword()`'s `recordActivity()` call.
- **Fix 2 — Atomic Admin Transition Guards ([adminController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/adminController.js)):** Added atomic `$ne` status-transition filters to `updateUserStatus`, `approveRestaurant`, `suspendRestaurant`, and `updateDeliveryPartnerApproval`, and gated `updateAdminTicket` notifications on `hasReply || statusChanged` so repeated same-status or priority-only updates cannot enqueue duplicate emails.
- **Fix 3 — Single In-App Failure Notice ([paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js)):** Gated `verifyPayment` invalid-signature notification creation on `previousPaymentDoc?.paymentStatus === 'CREATED'` while preserving `dedupeKey: payment_failed:<paymentId>`.
- **Fix 4 — Deterministic Refund Failure Dedupe ([paymentController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/paymentController.js)):** Replaced webhook delivery-header dependence in `refund.failed` with deterministic `refund_failed:${refundEntity.id || payment._id.toString()}`.
- **Fix 5 — Post-Commit Restaurant Lookup Isolation ([orderController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/orderController.js), [deliveryController.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/controllers/deliveryController.js)):** Guarded post-commit `Restaurant.findById()` calls in `cancelOrder` and `failDelivery` with `.catch(() => null)` so restaurant lookup failures never abort committed responses.
- **Fix 6 — Regression Coverage ([emailTemplatesAndCoverage.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/emailTemplatesAndCoverage.test.js)):** Added assertions verifying `PASSWORD_RESET_COMPLETED` `ActivityLog` persistence, repeated same-status admin request suppression, repeated invalid-signature `verifyPayment` deduplication, non-Razorpay `:part:1`/`:part:2` partial refunds, `processRefund` `REJECT` branch, `/support/tickets/:id/reply` bidirectional notifications, and post-commit `Restaurant.findById` outage resilience.

#### Verification Results (Post-Edit — Final)
- **Stage 1, 2, 3A & 3B Targeted Email Suites:** `3/3` files passed, `22/22` tests passed ([emailTemplatesAndCoverage.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/emailTemplatesAndCoverage.test.js) `9/9`, [emailOutbox.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/emailOutbox.test.js) `7/7`, [emailSecurity.test.js](file:///d:/Full%20Stack%20Projects/Project%201/server/tests/emailSecurity.test.js) `6/6`).
- **Complete Backend Test Suite (`npm --workspace=server run test -- --maxWorkers=2`):** `16/16` files passed, `82/82` tests passed.
- **Complete Frontend Test Suite (`npm --workspace=client run test`):** `8/8` files passed, `24/24` tests passed.
- **Builds & Syntax Verification:** `node --check` passed on all `server/src/**/*.js` files; `npm --workspace=client run build` (`vite build`) succeeded cleanly (`✓ built in 22.32s`).
- **Production Dependency Audits (`--omit=dev`):** `client` reported `0 vulnerabilities`; `server` reported `2 critical` severity advisories on transitive `mongodb` under `mongoose` (`GHSA-qmhq-mh7j-xr7c`, `GHSA-77w5-j825-v4qm`, fix requires breaking `mongoose@9.13.3` upgrade; dependencies unchanged per scope).
- **Remaining Limitations:** High-frequency kitchen/delivery steps (`acceptOrder`, `PREPARING`, `READY_FOR_PICKUP`, `OPEN` rider broadcasts, `acceptAssignment`, `PICKED_UP`, `OUT_FOR_DELIVERY`) remain real-time Socket.IO/in-app only to prevent email fatigue; delivery remains at-least-once across mid-SMTP-commit crashes; Render Free sleep pauses worker polling until next wake-up; live SMTP/DNS/encryption secrets remain unconfigured pending production deployment sign-off; server dependency audit still flags the upstream transitive `mongodb`/`mongoose` advisory pending a dedicated dependency-upgrade decision.

---

### Dependency Security Remediation & Render Blueprint Prep (2026-12-10)

> **Status:** **COMPLETE & VERIFIED (Local Uncommitted — Pending Commit, Encryption Key in Render, & Push)**

- **Render Runtime Verified:** Inspected Render deployment log (`dep-dcbt6h60tbcc73e9nv20`, commit `04acbbc`) for `foodweb-api-xf1o`: production service runs **Node.js `24.22.1`** (satisfying `>= 20.19.0`).
- **Security Upgrade (`mongoose@9.13.4` / `mongodb@7.9.1`):**
  - Upgraded `mongoose` in [server/package.json](file:///d:/Full%20Stack%20Projects/Project%201/server/package.json) (`^9.13.3` -> resolved `9.13.4`, bringing in `mongodb@7.9.1` >= `7.8.0`), remediating both `GHSA-qmhq-mh7j-xr7c` (SRV parent-domain guard bypass) and `GHSA-77w5-j825-v4qm` (`timeoutMS` connection pool desync).
  - Added `"engines": { "node": ">=20.19.0" }` in [server/package.json](file:///d:/Full%20Stack%20Projects/Project%201/server/package.json).
  - Refactored `userSchema.pre('save')` in [User.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/models/User.js#L134-L137) to promise-based `async function hashPassword()` without the deprecated Mongoose 8 `next()` callback.
  - Updated `runWithOptionalTransaction()` in [db.js](file:///d:/Full%20Stack%20Projects/Project%201/server/src/config/db.js#L195-L202) to recognize `mongodb@7.9`'s standalone `'does not support retryable writes'` error in non-production environments while continuing to fail closed with `503` in `production`.
  - Declared `- key: EMAIL_OUTBOX_ENCRYPTION_KEY` (`sync: false`) in [render.yaml](file:///d:/Full%20Stack%20Projects/Project%201/render.yaml#L47-L52) so Render Blueprint sync preserves the manually entered encryption secret.
- **Verification Results (Post-Upgrade):**
  - **Complete Backend Test Suite (`npm --workspace=server run test -- --maxWorkers=2`):** `16/16` files passed, `82/82` tests passed.
  - **Complete Frontend Test Suite (`npm --workspace=client run test`):** `8/8` files passed, `24/24` tests passed.
  - **Builds & Syntax Verification:** `node --check` passed on all `server/src/**/*.js` files; `vite build` succeeded cleanly (`✓ built in 26.55s`).
  - **Production Dependency Audits (`--omit=dev`):** `found 0 vulnerabilities` in both `server` and `client`.
