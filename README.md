# Waize Offer System Backend

This repository contains the backend Express server supporting the new **Make an Offer** workflow for the Waize Mobile Application. It also includes an interactive, glassmorphic developer console to test and verify all backend scenarios locally.

## Features & Requirements Met

1. **Offer APIs**: Full implementation of Create, Get, Accept, Reject, Counter, Accept Counter, and Reject Counter.
2. **Auto-Closure of Pending Offers**: When an offer is accepted (either directly or via a counter-offer), all other pending or countered offers for that product are automatically marked as `NOT_SELECTED`.
3. **Buyer-Specific Pricing**: When an offer is accepted, the negotiated price becomes visible *only* to the buyer who submitted that offer. Other users requesting the product details will see the original public price unchanged.
4. **Offer Expiration**: Automatic background check marks pending and countered offers older than 48h / 72h as `EXPIRED` and sends notifications.
5. **Real-time Notifications**: Triggers structured notifications (with appropriate navigation screens: `OFFER`, `CHECKOUT`, `PRODUCT`, `ORDER`) for all status updates. Includes a local notifications log and optional Firebase Cloud Messaging (FCM) push integration.

---

## Getting Started

### 1. Install Dependencies
Navigate to the `backend` folder and install:
```bash
npm install
```

### 2. Configure Environment (Optional)
A `.env` file is generated with default port `5000`. 
If you want to test real FCM push notifications, add your Firebase credentials to `.env`:
```env
PORT=5000
FCM_PROJECT_ID=your-project-id
FCM_CLIENT_EMAIL=your-client-email
FCM_PRIVATE_KEY="your-private-key"
```
*Alternatively, place your service account file as `firebase-service-account.json` in the root of the backend folder.* If no credentials are found, the backend runs in **mock mode**, logging push payloads to the terminal and database for easy inspection.

### 3. Run the Server
Start the server in development mode (hot-reloads on file changes):
```bash
npm run dev
```
Or start normally:
```bash
npm start
```

Once running, open your browser and navigate to:
**[http://localhost:5000](http://localhost:5000)** to access the developer testing console.

---

## API Specifications

All endpoints use `Content-Type: application/json`. Pass `X-User-Id` header (or `userId` query parameter) to fetch product details with buyer-specific pricing.

### Offers

* **Create Offer**: `POST /api/offers`
  - Body: `{ productId, buyerId, offerPrice, expirationHours }`
* **Get Offers**: `GET /api/offers`
  - Query filters: `productId`, `buyerId`, `sellerId`, `status`
* **Accept Offer**: `POST /api/offers/:id/accept`
* **Reject Offer**: `POST /api/offers/:id/reject`
* **Counter Offer**: `POST /api/offers/:id/counter`
  - Body: `{ counterPrice }`
* **Accept Counter Offer**: `POST /api/offers/:id/counter/accept`
* **Reject Counter Offer**: `POST /api/offers/:id/counter/reject`

### Products

* **Get Products**: `GET /api/products` (Checks if buyer has an accepted offer and overrides `price`)
* **Get Single Product**: `GET /api/products/:id` (Checks if buyer has an accepted offer)

### Notifications & Device Tokens

* **Get Notifications**: `GET /api/notifications`
* **Register FCM Device Token**: `POST /api/notifications/register-token`
  - Body: `{ userId, token }`

### Developer Telemetry

* **Simulate Expiration (Time Travel)**: `POST /api/dev/time-travel`
  - Body: `{ hoursForward }` (e.g., `48` or `72` to fast-forward and test expirations)
* **Reset Database**: `POST /api/dev/reset`
* **Get Raw DB**: `GET /api/dev/db?collection=<offers|products|notifications|deviceTokens>`
