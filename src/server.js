const express = require('express');
const cors = require('cors');
const path = require('path');
require('dotenv').config();

const db = require('./db');
const { sendNotification } = require('./notificationService');

const app = express();
const PORT = process.env.PORT || 5000;

// Safe wrapper to forward async errors to Express error handler
const asyncHandler = fn => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

// Monkey-patch app.get and app.post to automatically wrap handlers in asyncHandler
const originalGet = app.get.bind(app);
const originalPost = app.post.bind(app);

app.get = (path, ...handlers) => {
  return originalGet(path, ...handlers.map(h => typeof h === 'function' ? asyncHandler(h) : h));
};

app.post = (path, ...handlers) => {
  return originalPost(path, ...handlers.map(h => typeof h === 'function' ? asyncHandler(h) : h));
};

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

const { auth, optionalAuth } = require('./middleware/auth');

// Helper to get active user ID from request headers, query params, or authenticated JWT user payload
function getRequesterId(req) {
  return (req.user && req.user.id) || req.headers['x-user-id'] || req.query.userId || null;
}

// Helper to validate MongoDB ObjectId format
function isValidObjectId(id) {
  return typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id);
}

// ----------------------------------------------------
// PRODUCT APIs
// ----------------------------------------------------

// Get all products (with buyer-specific price override if userId is passed)
app.get('/api/products', optionalAuth, async (req, res) => {
  const userId = getRequesterId(req);
  const products = await db.getProducts();
  const offers = await db.getOffers();

  const mappedProducts = products.map(product => {
    // Find if this buyer has an accepted offer for this product
    const acceptedOffer = offers.find(o => 
      o.productId === product.id && 
      o.buyerId === userId && 
      o.status === 'ACCEPTED'
    );

    if (acceptedOffer) {
      return {
        ...product,
        price: acceptedOffer.offerPrice, // Override price for this buyer only
        negotiatedPrice: acceptedOffer.offerPrice,
        hasAcceptedOffer: true,
        offerId: acceptedOffer.id
      };
    }

    return {
      ...product,
      price: product.originalPrice,
      hasAcceptedOffer: false
    };
  });

  res.json(mappedProducts);
});

// Get single product (with buyer-specific price override if userId is passed)
app.get('/api/products/:id', optionalAuth, async (req, res) => {
  const { id } = req.params;
  const userId = getRequesterId(req);
  
  if (!isValidObjectId(id)) {
    return res.status(400).json({ error: "Invalid product ID format." });
  }

  const product = await db.getProductById(id);
  if (!product) {
    return res.status(404).json({ error: "Product not found" });
  }

  const offers = await db.getOffers();
  const acceptedOffer = offers.find(o => 
    o.productId === id && 
    o.buyerId === userId && 
    o.status === 'ACCEPTED'
  );

  if (acceptedOffer) {
    return res.json({
      ...product,
      price: acceptedOffer.offerPrice, // Negotiated price
      negotiatedPrice: acceptedOffer.offerPrice,
      hasAcceptedOffer: true,
      offerId: acceptedOffer.id
    });
  }

  return res.json({
    ...product,
    price: product.originalPrice,
    hasAcceptedOffer: false
  });
});


// ----------------------------------------------------
// OFFER APIs
// ----------------------------------------------------

// Get all offers (supports filtering by productId, buyerId, sellerId)
app.get('/api/offers', auth, async (req, res) => {
  const { productId, buyerId, sellerId, status } = req.query;
  let offers = await db.getOffers();

  if (productId) {
    if (!isValidObjectId(productId)) return res.status(400).json({ error: "Invalid productId format." });
    offers = offers.filter(o => o.productId === productId);
  }
  if (buyerId) {
    if (!isValidObjectId(buyerId)) return res.status(400).json({ error: "Invalid buyerId format." });
    offers = offers.filter(o => o.buyerId === buyerId);
  }
  if (status) {
    offers = offers.filter(o => o.status === status);
  }
  if (sellerId) {
    if (!isValidObjectId(sellerId)) return res.status(400).json({ error: "Invalid sellerId format." });
    offers = offers.filter(o => o.sellerId === sellerId);
  }

  res.json(offers);
});

// Create Offer
app.post('/api/offers', auth, async (req, res) => {
  const { productId, buyerId, offerPrice, expirationHours } = req.body;

  if (!productId || !buyerId || !offerPrice) {
    return res.status(400).json({ error: "Missing required fields: productId, buyerId, offerPrice" });
  }

  if (!isValidObjectId(productId) || !isValidObjectId(buyerId)) {
    return res.status(400).json({ error: "productId and buyerId must be valid 24-character hexadecimal MongoDB ObjectIds." });
  }

  const price = parseFloat(offerPrice);
  if (isNaN(price) || price <= 0) {
    return res.status(400).json({ error: "offerPrice must be a positive number." });
  }

  const product = await db.getProductById(productId);
  if (!product) {
    return res.status(404).json({ error: "Product not found" });
  }

  if (product.acceptedOfferId) {
    return res.status(409).json({ error: "This product already has an accepted offer." });
  }

  // Calculate expiration time (default to 48 hours)
  const hours = parseInt(expirationHours) || 48;
  const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();

  const newOffer = {
    productId,
    buyerId,
    sellerId: product.sellerId,
    offerPrice: price,
    status: 'PENDING',
    expiresAt
  };

  const created = await db.createOffer(newOffer);

  // Trigger Notification to Seller
  await sendNotification(
    product.sellerId,
    "Nouveau message de Waize",
    `Vous avez reçu une offre de ${price}€ pour votre produit: ${product.title}`,
    { productId, offerId: created.id, screen: "OFFER" },
    "OFFER_NEW"
  );

  res.status(201).json(created);
});

// Accept Offer (by Seller)
app.post('/api/offers/:id/accept', auth, async (req, res) => {
  const { id } = req.params;
  const offer = await db.getOfferById(id);

  if (!offer) {
    return res.status(404).json({ error: "Offer not found" });
  }

  if (offer.status !== 'PENDING' && offer.status !== 'COUNTERED') {
    return res.status(400).json({ error: `Cannot accept offer in ${offer.status} status.` });
  }

  if (new Date(offer.expiresAt) <= new Date()) {
    return res.status(400).json({ error: "Cannot accept an expired offer." });
  }

  // 1. Update this offer to ACCEPTED
  const updatedOffer = await db.updateOffer(id, { status: 'ACCEPTED' });
  const product = await db.getProductById(offer.productId);

  // 2. Lock the product: set acceptedOfferId and acceptedOfferBuyerId on the Product table
  await db.acceptOfferInProduct(offer.productId, offer.id, offer.buyerId);

  // 3. Auto-close remaining pending/countered offers for this product
  const allOffers = await db.getOffers();
  const otherOffers = allOffers.filter(o => o.productId === offer.productId && o.id !== id);

  for (const other of otherOffers) {
    if (other.status === 'PENDING' || other.status === 'COUNTERED') {
      await db.updateOffer(other.id, { status: 'NOT_SELECTED' });
      
      // Notify other buyers their offer was not selected
      await sendNotification(
        other.buyerId,
        "Offre non retenue",
        `Le produit "${product.title}" n'est plus disponible car une autre offre a été acceptée.`,
        { productId: offer.productId, screen: "PRODUCT" },
        "OFFER_CLOSED"
      );
    }
  }

  // 4. Notify the winning buyer
  await sendNotification(
    offer.buyerId,
    "Offre Acceptée !",
    `Félicitations, le vendeur a accepté votre offre de ${offer.offerPrice}€ pour "${product.title}" ! Vous pouvez procéder au paiement.`,
    { productId: offer.productId, offerId: id, screen: "CHECKOUT" },
    "OFFER_ACCEPTED"
  );

  res.json(updatedOffer);
});

// Reject Offer (by Seller)
app.post('/api/offers/:id/reject', auth, async (req, res) => {
  const { id } = req.params;
  const offer = await db.getOfferById(id);

  if (!offer) {
    return res.status(404).json({ error: "Offer not found" });
  }

  if (offer.status !== 'PENDING') {
    return res.status(400).json({ error: `Cannot reject offer in ${offer.status} status` });
  }

  const updatedOffer = await db.updateOffer(id, { status: 'REJECTED' });
  const product = await db.getProductById(offer.productId);

  // Notify buyer
  await sendNotification(
    offer.buyerId,
    "Offre Refusée",
    `Désolé, le vendeur a refusé votre offre de ${offer.offerPrice}€ pour "${product.title}".`,
    { productId: offer.productId, offerId: id, screen: "PRODUCT" },
    "OFFER_REJECTED"
  );

  res.json(updatedOffer);
});

// Counter Offer (by Seller)
app.post('/api/offers/:id/counter', auth, async (req, res) => {
  const { id } = req.params;
  const { counterPrice } = req.body;

  const price = parseFloat(counterPrice);
  if (isNaN(price) || price <= 0) {
    return res.status(400).json({ error: "counterPrice must be a positive number." });
  }

  const offer = await db.getOfferById(id);
  if (!offer) {
    return res.status(404).json({ error: "Offer not found" });
  }

  if (offer.status !== 'PENDING') {
    return res.status(400).json({ error: `Cannot send counter offer for offer in ${offer.status} status` });
  }

  const updatedOffer = await db.updateOffer(id, {
    status: 'COUNTERED',
    counterPrice: price
  });

  const product = await db.getProductById(offer.productId);

  // Notify buyer of counter offer
  await sendNotification(
    offer.buyerId,
    "Nouvelle contre-proposition",
    `Le vendeur vous propose un nouveau prix de ${price}€ pour "${product.title}".`,
    { productId: offer.productId, offerId: id, screen: "OFFER" },
    "OFFER_COUNTER"
  );

  res.json(updatedOffer);
});

// Accept Counter Offer (by Buyer)
app.post('/api/offers/:id/counter/accept', auth, async (req, res) => {
  const { id } = req.params;
  const offer = await db.getOfferById(id);

  if (!offer) {
    return res.status(404).json({ error: "Offer not found" });
  }

  if (offer.status !== 'COUNTERED') {
    return res.status(400).json({ error: `No counter offer available to accept` });
  }

  // Accept counter offer: updates status to ACCEPTED and overrides offerPrice with counterPrice
  const updatedOffer = await db.updateOffer(id, {
    status: 'ACCEPTED',
    offerPrice: offer.counterPrice, // Update standard price to counterPrice
    counterPrice: null
  });

  const product = await db.getProductById(offer.productId);

  // Lock product
  await db.acceptOfferInProduct(offer.productId, offer.id, offer.buyerId);

  // Auto-close remaining pending/countered offers for this product
  const allOffers = await db.getOffers();
  const otherOffers = allOffers.filter(o => o.productId === offer.productId && o.id !== id);

  for (const other of otherOffers) {
    if (other.status === 'PENDING' || other.status === 'COUNTERED') {
      await db.updateOffer(other.id, { status: 'NOT_SELECTED' });
      
      // Notify other buyers
      await sendNotification(
        other.buyerId,
        "Offre non retenue",
        `Le produit "${product.title}" n'est plus disponible car une autre offre a été acceptée.`,
        { productId: offer.productId, screen: "PRODUCT" },
        "OFFER_CLOSED"
      );
    }
  }

  // Notify seller that the counter-offer was accepted
  await sendNotification(
    offer.sellerId,
    "Contre-proposition Acceptée !",
    `L'acheteur a accepté votre contre-proposition de ${updatedOffer.offerPrice}€ pour "${product.title}".`,
    { productId: offer.productId, offerId: id, screen: "ORDER" },
    "OFFER_COUNTER_ACCEPTED"
  );

  res.json(updatedOffer);
});

// Reject Counter Offer (by Buyer)
app.post('/api/offers/:id/counter/reject', auth, async (req, res) => {
  const { id } = req.params;
  const offer = await db.getOfferById(id);

  if (!offer) {
    return res.status(404).json({ error: "Offer not found" });
  }

  if (offer.status !== 'COUNTERED') {
    return res.status(400).json({ error: `No counter offer available to reject` });
  }

  const updatedOffer = await db.updateOffer(id, {
    status: 'REJECTED',
    counterPrice: null
  });

  const product = await db.getProductById(offer.productId);

  // Notify seller of counter-offer rejection
  await sendNotification(
    offer.sellerId,
    "Contre-proposition Refusée",
    `L'acheteur a refusé votre contre-proposition pour "${product.title}".`,
    { productId: offer.productId, offerId: id, screen: "PRODUCT" },
    "OFFER_COUNTER_REJECTED"
  );

  res.json(updatedOffer);
});


// ----------------------------------------------------
// NOTIFICATION & TOKENS APIs
// ----------------------------------------------------

// Get notifications for a user
app.get('/api/notifications', auth, async (req, res) => {
  const userId = getRequesterId(req);
  const notifs = await db.getNotifications(userId);
  res.json(notifs);
});

// Register FCM Device Token
app.post('/api/notifications/register-token', auth, async (req, res) => {
  const { userId, token } = req.body;
  if (!userId || !token) {
    return res.status(400).json({ error: "Missing userId or token" });
  }
  if (!isValidObjectId(userId)) {
    return res.status(400).json({ error: "userId must be a valid MongoDB ObjectId." });
  }
  await db.registerToken(userId, token);
  res.json({ success: true, message: "Token registered successfully" });
});


// ----------------------------------------------------
// DEVELOPER HELPERS (Time travel, users query, and DB Reset)
// ----------------------------------------------------

// Get list of database users to populate the testing dashboard dynamically
app.get('/api/dev/users', async (req, res) => {
  const users = await db.prisma.user.findMany({
    take: 20,
    select: { id: true, name: true, role: true }
  });
  res.json(users);
});

// Time travel: shift offer expiresAt dates to simulate expiration
app.post('/api/dev/time-travel', async (req, res) => {
  const { hoursForward } = req.body;
  if (!hoursForward) {
    return res.status(400).json({ error: "Missing hoursForward" });
  }

  const shiftMs = hoursForward * 60 * 60 * 1000;
  const now = new Date();
  
  // Load all pending/countered offers and shift expiration backward
  const activeOffers = await db.prisma.productOffer.findMany({
    where: {
      status: { in: ['PENDING', 'COUNTERED'] }
    }
  });

  for (const offer of activeOffers) {
    const currentExpires = new Date(offer.expiresAt).getTime();
    await db.prisma.productOffer.update({
      where: { id: offer.id },
      data: {
        expiresAt: new Date(currentExpires - shiftMs)
      }
    });
  }

  // Trigger manual check
  const expiredCount = await checkExpirations();

  res.json({
    success: true,
    message: `Time traveled forward by ${hoursForward} hours. Expiration check triggered.`,
    expiredCount
  });
});

// Reset Database: only wipes offers and notifications we created, leaves Core data untouched.
app.post('/api/dev/reset', async (req, res) => {
  await db.reset();
  res.json({ success: true, message: "Database cleaned successfully." });
});

// Get raw DB collection for telemetry
app.get('/api/dev/db', async (req, res) => {
  const { collection } = req.query;
  const data = await db.load();
  if (collection && data[collection]) {
    res.json(data[collection]);
  } else {
    res.json(data);
  }
});


// ----------------------------------------------------
// EXPIRATION CHECKER LOGIC
// ----------------------------------------------------

async function checkExpirations() {
  const offers = await db.getOffers();
  const now = new Date();
  let expiredCount = 0;

  for (const offer of offers) {
    if ((offer.status === 'PENDING' || offer.status === 'COUNTERED') && new Date(offer.expiresAt) <= now) {
      await db.updateOffer(offer.id, { status: 'EXPIRED' });
      expiredCount++;

      const product = await db.getProductById(offer.productId);

      // Reset product lock if this accepted/pending offer expires
      await db.clearAcceptedOfferInProduct(offer.productId);

      // Notify buyer of expiration
      await sendNotification(
        offer.buyerId,
        "Offre Expirée",
        `Votre offre pour "${product ? product.title : 'produit'}" a expiré.`,
        { productId: offer.productId, offerId: offer.id, screen: "PRODUCT" },
        "OFFER_EXPIRED"
      );

      // Notify seller of expiration
      await sendNotification(
        offer.sellerId,
        "Offre Expirée",
        `L'offre reçue pour "${product ? product.title : 'produit'}" a expiré.`,
        { productId: offer.productId, offerId: offer.id, screen: "PRODUCT" },
        "OFFER_EXPIRED"
      );
    }
  }

  if (expiredCount > 0) {
    console.log(`[Expiration Checker] Marked ${expiredCount} offer(s) as EXPIRED.`);
  }
  return expiredCount;
}

// Run expiration checker every 60 seconds
setInterval(checkExpirations, 60 * 1000);

// ----------------------------------------------------
// PRODUCT SALE STATUS (Point 4)
// ----------------------------------------------------
app.patch('/api/products/mark-as-sale/:productId', auth, async (req, res) => {
  const { productId } = req.params;
  const { isSale } = req.body;

  if (isSale === undefined || typeof isSale !== 'boolean') {
    return res.status(400).json({ error: "isSale must be a boolean." });
  }

  const updatedProduct = await db.markAsSale(productId, isSale);
  res.json(updatedProduct);
});

app.patch('/api/products/:productId/sale-status', auth, async (req, res) => {
  const { productId } = req.params;
  const { isSale } = req.body;

  if (isSale === undefined || typeof isSale !== 'boolean') {
    return res.status(400).json({ error: "isSale must be a boolean." });
  }

  const updatedProduct = await db.markAsSale(productId, isSale);
  res.json(updatedProduct);
});

// ----------------------------------------------------
// PAYMENT HISTORY (Point 6)
// ----------------------------------------------------
app.get('/api/payment/my-payment-history', auth, async (req, res) => {
  const userId = getRequesterId(req);
  const page = req.query.page ? parseInt(req.query.page) : 1;
  const limit = req.query.limit ? parseInt(req.query.limit) : 20;

  const history = await db.myPaymentHistory(userId, page, limit);
  res.json(history);
});

// ----------------------------------------------------
// TRIP/DELIVERY APIs (Point 5)
// ----------------------------------------------------

// Create Trip/Delivery
const createTripHandler = async (req, res) => {
  const userId = getRequesterId(req);
  const { pickupLocation, dropoffLocation, productId } = req.body;

  if (!pickupLocation || !dropoffLocation) {
    return res.status(400).json({ error: "pickupLocation and dropoffLocation are required." });
  }

  const trip = await db.prisma.trip.create({
    data: {
      userId,
      pickupLocation,
      dropoffLocation,
      productId: productId || null,
      status: "PENDING",
      pickupLat: 5.3484,
      pickupLng: -4.0244,
      dropoffLat: 5.3599,
      dropoffLng: -4.0088,
      distance: 5.5,
      estimatedTime: "15 min",
      baseFare: 500,
      perKmCharge: 100,
      totalFee: 1050,
      netEarnings: 840
    }
  });

  // Notify all drivers of new mission
  const drivers = await db.prisma.user.findMany({ where: { role: "DRIVER" } });
  for (const driver of drivers) {
    await sendNotification(
      driver.id,
      "Nouvelle mission disponible",
      "Une nouvelle mission de livraison est disponible.",
      { tripId: trip.id, screen: "DELIVERY" },
      "MISSION_CREATED"
    );
  }

  res.status(201).json(trip);
};

app.post('/api/trip', auth, createTripHandler);
app.post('/api/trip/trips', auth, createTripHandler);

// Get available missions (for drivers)
app.get('/api/trip/missions/available', auth, async (req, res) => {
  const trips = await db.prisma.trip.findMany({
    where: { status: "PENDING" },
    orderBy: { createdAt: "desc" }
  });
  res.json(trips);
});

// Accept Mission
app.post('/api/trip/missions/accept', auth, async (req, res) => {
  const driverId = getRequesterId(req);
  const { tripId } = req.body;

  if (!tripId) {
    return res.status(400).json({ error: "tripId is required." });
  }

  const trip = await db.prisma.trip.findUnique({ where: { id: tripId } });
  if (!trip) {
    return res.status(404).json({ error: "Trip not found." });
  }

  const updatedTrip = await db.prisma.trip.update({
    where: { id: tripId },
    data: { status: "ACCEPTED", driverId }
  });

  // Notify user that driver has been assigned
  await sendNotification(
    trip.userId,
    "Chauffeur Assigné",
    "Votre mission a été acceptée by un chauffeur.",
    { tripId, screen: "DELIVERY" },
    "MISSION_ACCEPTED"
  );

  res.json(updatedTrip);
});

// Start Mission
app.post('/api/trip/missions/start', auth, async (req, res) => {
  const { tripId } = req.body;

  if (!tripId) {
    return res.status(400).json({ error: "tripId is required." });
  }

  const updatedTrip = await db.prisma.trip.update({
    where: { id: tripId },
    data: { status: "IN_PROGRESS" }
  });

  res.json(updatedTrip);
});

// Deliver Mission
app.post('/api/trip/missions/deliver', auth, async (req, res) => {
  const { tripId, proofImage } = req.body;

  if (!tripId) {
    return res.status(400).json({ error: "tripId is required." });
  }

  const trip = await db.prisma.trip.findUnique({ where: { id: tripId } });
  if (!trip) {
    return res.status(404).json({ error: "Trip not found." });
  }

  const updatedTrip = await db.prisma.trip.update({
    where: { id: tripId },
    data: { status: "DELIVERED", proofImage: proofImage || "https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d" }
  });

  // Notify customer
  await sendNotification(
    trip.userId,
    "Colis livré",
    "Votre colis a été marqué comme livré. Confirmez la réception.",
    { tripId, screen: "DELIVERY" },
    "MISSION_DELIVERED"
  );

  res.json(updatedTrip);
});

// Complete Mission (confirm received)
app.post('/api/trip/missions/complete', auth, async (req, res) => {
  const { tripId } = req.body;

  if (!tripId) {
    return res.status(400).json({ error: "tripId is required." });
  }

  const trip = await db.prisma.trip.findUnique({ where: { id: tripId } });
  if (!trip) {
    return res.status(404).json({ error: "Trip not found." });
  }

  const updatedTrip = await db.prisma.trip.update({
    where: { id: tripId },
    data: { status: "COMPLETED", deliveredAt: new Date() }
  });

  // Notify driver
  if (trip.driverId) {
    await sendNotification(
      trip.driverId,
      "Mission confirmée",
      "La réception du colis a été confirmée. Vos gains ont été crédités.",
      { tripId, screen: "DELIVERY" },
      "MISSION_COMPLETED"
    );
  }

  res.json(updatedTrip);
});

// Get Trip Tracking
app.get('/api/trip/missions/:id/tracking', auth, async (req, res) => {
  const { id } = req.params;
  const trip = await db.prisma.trip.findUnique({ where: { id } });
  if (!trip) {
    return res.status(404).json({ error: "Trip not found." });
  }

  res.json({
    tripId: trip.id,
    status: trip.status,
    pickupLocation: trip.pickupLocation,
    dropoffLocation: trip.dropoffLocation,
    distance: trip.distance,
    estimatedTime: trip.estimatedTime,
    driverLocation: {
      lat: 5.3520,
      lng: -4.0150
    }
  });
});

// Get Trip Details
app.get('/api/trip/missions/:id', auth, async (req, res) => {
  const { id } = req.params;
  const trip = await db.prisma.trip.findUnique({ where: { id } });
  if (!trip) {
    return res.status(404).json({ error: "Trip not found." });
  }

  res.json(trip);
});

// Global Error Handling Middleware
app.use((err, req, res, next) => {
  console.error('[Global Error Handler] Caught uncaught exception:', err);
  res.status(500).json({
    error: "Internal Server Error",
    message: err.message || "An unexpected error occurred"
  });
});

// Start server
app.listen(PORT, () => {
  console.log(`====================================================`);
  console.log(`Waize Offer Backend running at http://localhost:${PORT}`);
  console.log(`Developer testing console: http://localhost:${PORT}`);
  console.log(`====================================================`);
});
