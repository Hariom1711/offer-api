const express = require('express');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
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

// Monkey-patch app.get and app.post to automatically wrap handlers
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

// Helper to get active user ID from request headers or query params
function getRequesterId(req) {
  return req.headers['x-user-id'] || req.query.userId || null;
}

// ----------------------------------------------------
// PRODUCT APIs
// ----------------------------------------------------

// Get all products (with buyer-specific price override if userId is passed)
app.get('/api/products', (req) => {
  const userId = getRequesterId(req);
  const products = db.getProducts();
  const offers = db.getOffers();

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

  req.res.json(mappedProducts);
});

// Get single product (with buyer-specific price override if userId is passed)
app.get('/api/products/:id', (req, res) => {
  const { id } = req.params;
  const userId = getRequesterId(req);
  
  const product = db.getProductById(id);
  if (!product) {
    return res.status(404).json({ error: "Product not found" });
  }

  const offers = db.getOffers();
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
app.get('/api/offers', (req, res) => {
  const { productId, buyerId, sellerId, status } = req.query;
  let offers = db.getOffers();

  if (productId) offers = offers.filter(o => o.productId === productId);
  if (buyerId) offers = offers.filter(o => o.buyerId === buyerId);
  if (status) offers = offers.filter(o => o.status === status);

  if (sellerId) {
    const products = db.getProducts();
    const sellerProductIds = products.filter(p => p.sellerId === sellerId).map(p => p.id);
    offers = offers.filter(o => sellerProductIds.includes(o.productId));
  }

  // Populate details
  const products = db.getProducts();
  const users = db.load().users;

  const populatedOffers = offers.map(offer => {
    const product = products.find(p => p.id === offer.productId);
    const buyer = users.find(u => u.id === offer.buyerId);
    return {
      ...offer,
      productTitle: product ? product.title : 'Unknown Product',
      productImageUrl: product ? product.imageUrl : '',
      productOriginalPrice: product ? product.originalPrice : 0,
      buyerName: buyer ? buyer.name : 'Unknown Buyer'
    };
  });

  res.json(populatedOffers);
});

// Create Offer
app.post('/api/offers', async (req, res) => {
  const { productId, buyerId, offerPrice, expirationHours } = req.body;

  if (!productId || !buyerId || !offerPrice) {
    return res.status(400).json({ error: "Missing required fields: productId, buyerId, offerPrice" });
  }

  const product = db.getProductById(productId);
  if (!product) {
    return res.status(404).json({ error: "Product not found" });
  }

  // Calculate expiration time (default to 48 hours)
  const hours = parseInt(expirationHours) || 48;
  const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();

  const newOffer = {
    id: `offer-${uuidv4().substring(0, 8)}`,
    productId,
    buyerId,
    sellerId: product.sellerId,
    offerPrice: parseFloat(offerPrice),
    counterPrice: null,
    status: 'PENDING',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    expiresAt
  };

  db.createOffer(newOffer);

  // Trigger Notification to Seller
  await sendNotification(
    product.sellerId,
    "Nouveau message de Waize",
    `Vous avez reçu une offre de ${newOffer.offerPrice}€ pour votre produit: ${product.title}`,
    { productId, offerId: newOffer.id, screen: "OFFER" },
    "OFFER_NEW"
  );

  res.status(201).json(newOffer);
});

// Accept Offer (by Seller)
app.post('/api/offers/:id/accept', async (req, res) => {
  const { id } = req.params;
  const offer = db.getOfferById(id);

  if (!offer) {
    return res.status(404).json({ error: "Offer not found" });
  }

  if (offer.status !== 'PENDING' && offer.status !== 'COUNTER_OFFERED') {
    return res.status(400).json({ error: `Cannot accept offer in ${offer.status} status` });
  }

  // Update this offer to ACCEPTED
  const updatedOffer = db.updateOffer(id, { status: 'ACCEPTED' });
  const product = db.getProductById(offer.productId);

  // Auto-close remaining pending/countered offers for this product
  const allOffers = db.getOffers();
  const otherOffers = allOffers.filter(o => o.productId === offer.productId && o.id !== id);

  for (const other of otherOffers) {
    if (other.status === 'PENDING' || other.status === 'COUNTER_OFFERED') {
      db.updateOffer(other.id, { status: 'NOT_SELECTED' });
      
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

  // Notify the winning buyer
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
app.post('/api/offers/:id/reject', async (req, res) => {
  const { id } = req.params;
  const offer = db.getOfferById(id);

  if (!offer) {
    return res.status(404).json({ error: "Offer not found" });
  }

  if (offer.status !== 'PENDING') {
    return res.status(400).json({ error: `Cannot reject offer in ${offer.status} status` });
  }

  const updatedOffer = db.updateOffer(id, { status: 'REJECTED' });
  const product = db.getProductById(offer.productId);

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
app.post('/api/offers/:id/counter', async (req, res) => {
  const { id } = req.params;
  const { counterPrice } = req.body;

  if (!counterPrice) {
    return res.status(400).json({ error: "Missing counterPrice" });
  }

  const offer = db.getOfferById(id);
  if (!offer) {
    return res.status(404).json({ error: "Offer not found" });
  }

  if (offer.status !== 'PENDING') {
    return res.status(400).json({ error: `Cannot send counter offer for offer in ${offer.status} status` });
  }

  const updatedOffer = db.updateOffer(id, {
    status: 'COUNTER_OFFERED',
    counterPrice: parseFloat(counterPrice)
  });

  const product = db.getProductById(offer.productId);

  // Notify buyer of counter offer
  await sendNotification(
    offer.buyerId,
    "Nouvelle contre-proposition",
    `Le vendeur vous propose un nouveau prix de ${counterPrice}€ pour "${product.title}".`,
    { productId: offer.productId, offerId: id, screen: "OFFER" },
    "OFFER_COUNTER"
  );

  res.json(updatedOffer);
});

// Accept Counter Offer (by Buyer)
app.post('/api/offers/:id/counter/accept', async (req, res) => {
  const { id } = req.params;
  const offer = db.getOfferById(id);

  if (!offer) {
    return res.status(404).json({ error: "Offer not found" });
  }

  if (offer.status !== 'COUNTER_OFFERED') {
    return res.status(400).json({ error: `No counter offer available to accept` });
  }

  // Accept counter offer: updates status to ACCEPTED and overrides offerPrice with counterPrice
  const updatedOffer = db.updateOffer(id, {
    status: 'ACCEPTED',
    offerPrice: offer.counterPrice, // Update standard price to counterPrice
    counterPrice: null
  });

  const product = db.getProductById(offer.productId);

  // Auto-close remaining pending/countered offers for this product
  const allOffers = db.getOffers();
  const otherOffers = allOffers.filter(o => o.productId === offer.productId && o.id !== id);

  for (const other of otherOffers) {
    if (other.status === 'PENDING' || other.status === 'COUNTER_OFFERED') {
      db.updateOffer(other.id, { status: 'NOT_SELECTED' });
      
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
app.post('/api/offers/:id/counter/reject', async (req, res) => {
  const { id } = req.params;
  const offer = db.getOfferById(id);

  if (!offer) {
    return res.status(404).json({ error: "Offer not found" });
  }

  if (offer.status !== 'COUNTER_OFFERED') {
    return res.status(400).json({ error: `No counter offer available to reject` });
  }

  const updatedOffer = db.updateOffer(id, {
    status: 'REJECTED',
    counterPrice: null
  });

  const product = db.getProductById(offer.productId);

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
app.get('/api/notifications', (req, res) => {
  const userId = getRequesterId(req);
  res.json(db.getNotifications(userId));
});

// Register FCM Device Token
app.post('/api/notifications/register-token', (req, res) => {
  const { userId, token } = req.body;
  if (!userId || !token) {
    return res.status(400).json({ error: "Missing userId or token" });
  }
  db.registerToken(userId, token);
  res.json({ success: true, message: "Token registered successfully" });
});


// ----------------------------------------------------
// DEVELOPER HELPERS (Time travel and DB Reset)
// ----------------------------------------------------

// Time travel: shift offer expiresAt dates to simulate expiration
app.post('/api/dev/time-travel', async (req, res) => {
  const { hoursForward } = req.body;
  if (!hoursForward) {
    return res.status(400).json({ error: "Missing hoursForward" });
  }

  const shiftMs = hoursForward * 60 * 60 * 1000;
  const data = db.load();
  let expiredCount = 0;

  for (const offer of data.offers) {
    if (offer.status === 'PENDING' || offer.status === 'COUNTER_OFFERED') {
      // Adjust the expiration time backward to simulate time passing
      const currentExpires = new Date(offer.expiresAt).getTime();
      const newExpires = new Date(currentExpires - shiftMs).toISOString();
      offer.expiresAt = newExpires;
      offer.updatedAt = new Date().toISOString();
    }
  }
  db.save(data);

  // Trigger manual check
  expiredCount = await checkExpirations();

  res.json({
    success: true,
    message: `Time traveled forward by ${hoursForward} hours. Expiration check triggered.`,
    expiredCount
  });
});

// Reset Database
app.post('/api/dev/reset', (req, res) => {
  const data = db.reset();
  res.json({ success: true, message: "Database reset to seed data", data });
});

// Get raw DB collections for telemetry
app.get('/api/dev/db', (req, res) => {
  const { collection } = req.query;
  const data = db.load();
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
  const offers = db.getOffers();
  const now = new Date();
  let expiredCount = 0;

  for (const offer of offers) {
    if ((offer.status === 'PENDING' || offer.status === 'COUNTER_OFFERED') && new Date(offer.expiresAt) <= now) {
      db.updateOffer(offer.id, { status: 'EXPIRED' });
      expiredCount++;

      const product = db.getProductById(offer.productId);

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
