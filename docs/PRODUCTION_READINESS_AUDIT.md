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
