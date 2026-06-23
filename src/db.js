const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, '..', 'data', 'db.json');
const DATA_DIR = path.dirname(DB_PATH);

// Create data directory if it doesn't exist
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Initial seed data
const SEED_DATA = {
  products: [
    {
      id: "prod-1",
      title: "iPhone 15 Pro Max (256GB) - Space Black",
      description: "Excellent state, battery health 98%, original packaging and accessories included.",
      originalPrice: 1200,
      sellerId: "user-seller-1",
      imageUrl: "https://images.unsplash.com/photo-1695048133142-1a20484d2569?w=500&auto=format&fit=crop&q=60"
    },
    {
      id: "prod-2",
      title: "PlayStation 5 Console (Slim Digital Edition)",
      description: "Includes two DualSense controllers. Purchased 3 months ago, barely used.",
      originalPrice: 450,
      sellerId: "user-seller-1",
      imageUrl: "https://images.unsplash.com/photo-1606813907291-d86efa9b94db?w=500&auto=format&fit=crop&q=60"
    },
    {
      id: "prod-3",
      title: "MacBook Air M2 (16GB RAM, 512GB SSD)",
      description: "Midnight color, very clean, no scratches. Comes with Apple care till Dec 2026.",
      originalPrice: 1400,
      sellerId: "user-seller-1",
      imageUrl: "https://images.unsplash.com/photo-1517336714731-489689fd1ca8?w=500&auto=format&fit=crop&q=60"
    }
  ],
  users: [
    { id: "user-buyer-1", name: "Buyer Alice", role: "buyer" },
    { id: "user-buyer-2", name: "Buyer Bob", role: "buyer" },
    { id: "user-seller-1", name: "Seller Charlie", role: "seller" }
  ],
  offers: [],
  notifications: [],
  deviceTokens: {} // { userId: [token1, token2] }
};

// Database class
class Database {
  constructor() {
    this.init();
  }

  init() {
    if (!fs.existsSync(DB_PATH)) {
      this.save(SEED_DATA);
    }
  }

  load() {
    try {
      const content = fs.readFileSync(DB_PATH, 'utf8');
      return JSON.parse(content);
    } catch (error) {
      console.error("Error reading database file, returning seed data", error);
      return SEED_DATA;
    }
  }

  save(data) {
    try {
      fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf8');
    } catch (error) {
      console.error("Error writing to database file", error);
    }
  }

  reset() {
    this.save(SEED_DATA);
    return SEED_DATA;
  }

  // Product helper methods
  getProducts() {
    return this.load().products;
  }

  getProductById(id) {
    return this.getProducts().find(p => p.id === id);
  }

  // Offer helper methods
  getOffers() {
    return this.load().offers;
  }

  getOfferById(id) {
    return this.getOffers().find(o => o.id === id);
  }

  getOffersByProduct(productId) {
    return this.getOffers().filter(o => o.productId === productId);
  }

  createOffer(offer) {
    const data = this.load();
    data.offers.push(offer);
    this.save(data);
    return offer;
  }

  updateOffer(id, updates) {
    const data = this.load();
    const index = data.offers.findIndex(o => o.id === id);
    if (index !== -1) {
      data.offers[index] = { ...data.offers[index], ...updates, updatedAt: new Date().toISOString() };
      this.save(data);
      return data.offers[index];
    }
    return null;
  }

  // Notification helper methods
  getNotifications(userId) {
    const all = this.load().notifications;
    return userId ? all.filter(n => n.userId === userId) : all;
  }

  createNotification(notification) {
    const data = this.load();
    const newNotification = {
      id: `notif-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      createdAt: new Date().toISOString(),
      read: false,
      ...notification
    };
    data.notifications.unshift(newNotification); // Newest first
    this.save(data);
    return newNotification;
  }

  // FCM token helpers
  registerToken(userId, token) {
    const data = this.load();
    if (!data.deviceTokens) data.deviceTokens = {};
    if (!data.deviceTokens[userId]) data.deviceTokens[userId] = [];
    
    if (!data.deviceTokens[userId].includes(token)) {
      data.deviceTokens[userId].push(token);
      this.save(data);
    }
    return true;
  }

  getTokens(userId) {
    const data = this.load();
    return (data.deviceTokens && data.deviceTokens[userId]) || [];
  }
}

module.exports = new Database();
