# FoodWeb API & Real-Time Architecture Documentation

Base URL: `/api/v1`

Response Envelope:
```json
{
  "success": true,
  "message": "Human readable status",
  "data": {},
  "meta": { "page": 1, "limit": 12, "total": 40, "totalPages": 4 }
}
```

---

## 1. Authentication & Security Flow

1. Registration (`POST /auth/register`) supports `CUSTOMER`, `RESTAURANT`, and `DELIVERY`. `ADMIN` self-registration is blocked (`400`/`403`).
2. Passwords are hashed using `bcryptjs` (12 salt rounds).
3. Login (`POST /auth/login`) issues a short-lived JWT Access Token (`15m`) and a Refresh Token (`7d`) stored as `HttpOnly` cookies (`accessToken`, `refreshToken`) and returns `accessToken` for Socket.IO/Bearer clients.
4. Refresh (`POST /auth/refresh`) validates the refresh token against SHA-256 hashed entries in `User.refreshTokens` and performs token rotation.
5. Password Reset (`POST /auth/forgot-password` & `POST /auth/reset-password`) stores a SHA-256 hashed 30-minute token in `PasswordResetToken` and revokes all active refresh sessions upon reset.

---

## 2. REST API Endpoints

### Auth
- `POST /api/v1/auth/register` — Register Customer, Restaurant, or Delivery Partner
- `POST /api/v1/auth/login` — Authenticate and set session cookies
- `POST /api/v1/auth/refresh` — Rotate refresh token & issue new access token
- `POST /api/v1/auth/logout` — Revoke refresh token & clear cookies
- `GET /api/v1/auth/me` — Fetch current authenticated user & restaurant profile
- `POST /api/v1/auth/verify-email` — Verify email token
- `POST /api/v1/auth/forgot-password` — Generate password reset email
- `POST /api/v1/auth/reset-password` — Reset password with token

### Users & Addresses (Authenticated)
- `GET /api/v1/users/profile` | `PATCH /api/v1/users/profile`
- `GET /api/v1/users/addresses` | `POST /api/v1/users/addresses` | `PATCH /api/v1/users/addresses/:id` | `DELETE /api/v1/users/addresses/:id`
- `GET /api/v1/users/favourites` | `POST /api/v1/users/favourites/:restaurantId`

### Restaurants & Discovery
- `GET /api/v1/restaurants` — List approved restaurants (`q`, `cuisine`, `pureVeg`, `foodType`, `minRating`, `maxPrice`, `maxDeliveryTime`, `city`, `sort`, `page`, `limit`)
- `GET /api/v1/restaurants/trending-items` — Top dishes from approved open restaurants
- `GET /api/v1/restaurants/search?q=` — Combined restaurant & dish search
- `GET /api/v1/restaurants/:slug` — Restaurant details, active categories, menu items & reviews
- `GET /api/v1/restaurants/:id/menu` — Restaurant categories & menu items
- `GET /api/v1/restaurants/me/profile` — Partner's own restaurant
- `GET /api/v1/restaurants/me/analytics` — Partner revenue & popular items aggregations
- `POST /api/v1/restaurants` | `PATCH /api/v1/restaurants/:id` — Partner create/update

### Menu & Categories (`RESTAURANT` Role)
- `GET /api/v1/menu/categories` | `POST /api/v1/menu/categories` | `PATCH /api/v1/menu/categories/:id` | `DELETE /api/v1/menu/categories/:id`
- `GET /api/v1/menu/my-items` | `POST /api/v1/menu` | `PATCH /api/v1/menu/:id` | `PATCH /api/v1/menu/:id/availability` | `DELETE /api/v1/menu/:id`

### Cart & Coupons (`CUSTOMER` Role for Cart)
- `GET /api/v1/cart` — Server-recalculated cart items, subtotal, discount, tax, delivery & platform fees
- `POST /api/v1/cart/items` — Add item (returns `409 DIFFERENT_RESTAURANT` unless `replaceCart: true`)
- `PATCH /api/v1/cart/items/:id` | `DELETE /api/v1/cart/items/:id` | `DELETE /api/v1/cart`
- `POST /api/v1/cart/coupon` | `DELETE /api/v1/cart/coupon`
- `GET /api/v1/coupons/active` | `POST /api/v1/coupons/validate`

### Orders & Lifecycle
- `POST /api/v1/orders` — Create order (recalculates prices from live DB items & snapshots them)
- `GET /api/v1/orders` — Customer order history
- `GET /api/v1/orders/:id` — Order detail (strictly authorized to customer, restaurant owner, assigned rider, or admin)
- `POST /api/v1/orders/:id/reorder` — Populate cart from historical order
- `PATCH /api/v1/orders/:id/cancel` — Cancel eligible order & initiate refund if paid

### Restaurant Orders (`RESTAURANT` Role)
- `GET /api/v1/restaurant/orders`
- `PATCH /api/v1/restaurant/orders/:id/accept`
- `PATCH /api/v1/restaurant/orders/:id/reject`
- `PATCH /api/v1/restaurant/orders/:id/status` (`PREPARING`, `READY_FOR_PICKUP`)

### Delivery (`DELIVERY` Role, requires `APPROVED`)
- `PATCH /api/v1/delivery/availability` — Online/Offline toggle
- `PATCH /api/v1/delivery/location` — Update GPS coordinates & stream to active order room
- `PATCH /api/v1/delivery/profile`
- `GET /api/v1/delivery/assignments` — Active assignment + open assignments
- `POST /api/v1/delivery/assignments/:id/accept` | `POST /api/v1/delivery/assignments/:id/decline`
- `PATCH /api/v1/delivery/orders/:id/status` (`PICKED_UP`, `OUT_FOR_DELIVERY`, `DELIVERED`)
- `GET /api/v1/delivery/history` | `GET /api/v1/delivery/earnings`

### Payments (Razorpay)
- `GET /api/v1/payments/config-status`
- `POST /api/v1/payments/create-order` — Creates Razorpay order
- `POST /api/v1/payments/verify` — Verifies HMAC-SHA256 signature (`razorpay_order_id|razorpay_payment_id`)
- `POST /api/v1/payments/webhook` — Verifies `x-razorpay-signature` against raw body
- `POST /api/v1/payments/refund` — Admin refund processing

### Reviews, Notifications, Support & Uploads
- `POST /api/v1/reviews` | `GET /api/v1/reviews/me` | `GET /api/v1/reviews/restaurant/:restaurantId`
- `GET /api/v1/notifications` | `PATCH /api/v1/notifications/:id/read` | `PATCH /api/v1/notifications/read-all`
- `GET /api/v1/support/tickets` | `POST /api/v1/support/tickets` | `GET /api/v1/support/tickets/:id` | `POST /api/v1/support/tickets/:id/reply`
- `POST /api/v1/uploads/image` — Multipart Cloudinary upload

### Admin (`ADMIN` Role)
- `GET /api/v1/admin/dashboard` | `GET /api/v1/admin/analytics`
- `GET /api/v1/admin/users` | `PATCH /api/v1/admin/users/:id/status`
- `GET /api/v1/admin/restaurants` | `PATCH /api/v1/admin/restaurants/:id/approve` | `PATCH /api/v1/admin/restaurants/:id/suspend`
- `GET /api/v1/admin/delivery-partners` | `PATCH /api/v1/admin/delivery-partners/:id/status`
- `GET /api/v1/admin/orders` | `GET /api/v1/admin/payments` | `GET /api/v1/admin/refunds`
- `GET /api/v1/admin/coupons` | `POST /api/v1/admin/coupons` | `PATCH /api/v1/admin/coupons/:id/toggle` | `DELETE /api/v1/admin/coupons/:id`
- `GET /api/v1/admin/reviews` | `PATCH /api/v1/admin/reviews/:id/visibility`
- `GET /api/v1/admin/support` | `PATCH /api/v1/admin/support/:id`
- `GET /api/v1/admin/settings` | `PATCH /api/v1/admin/settings`
- `GET /api/v1/admin/activity-logs` | `GET /api/v1/admin/export/orders`

---

## 3. Socket.IO Real-Time Events

Connections authenticate via cookie or `socket.handshake.auth.token`. Users are joined to `user:<id>`, `role:<role>`, `restaurant:<id>` (owners), and authorized `order:<id>` rooms (`order:join`).

Events emitted by server after MongoDB persistence:
- `order:placed`, `order:accepted`, `order:rejected`, `order:preparing`, `order:ready`, `order:cancelled`
- `delivery:assigned`, `delivery:accepted`, `delivery:pickedup`, `delivery:outfordelivery`, `delivery:delivered`, `delivery:location`
- `notification:new`

---

## 4. Database Collections (18 Models)
`User`, `Restaurant`, `Category`, `MenuItem`, `Cart`, `Address`, `Order`, `Review`, `Payment`, `Coupon`, `DeliveryAssignment`, `Notification`, `Refund`, `SupportTicket`, `Transaction`, `ActivityLog`, `PasswordResetToken`, `PlatformSettings`.
