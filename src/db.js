const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

class Database {
  constructor() {
    this.prisma = prisma;
  }

  // Helper to load full database state (for dev raw DB viewer)
  async load() {
    const products = await this.getProducts();
    const offers = await this.getOffers();
    const notifications = await this.getNotifications();
    return {
      products,
      offers,
      notifications,
      deviceTokens: {}
    };
  }

  // Reset database: We don't want to wipe the client's production DB!
  // Instead, we will clean up ONLY the custom test offers and notifications we created,
  // leaving the core user and product databases untouched.
  async reset() {
    try {
      console.log("[DB Reset] Deleting test product offers and notifications...");
      await prisma.productOffer.deleteMany({});
      await prisma.notifications.deleteMany({});
      
      // Clear accepted offer fields on products
      await prisma.product.updateMany({
        data: {
          acceptedOfferId: null,
          acceptedOfferBuyerId: null
        }
      });
      return { success: true };
    } catch (e) {
      console.error("[DB Reset Failed]", e);
      throw e;
    }
  }

  // Product helper methods
  async getProducts() {
    const prods = await prisma.product.findMany({
      where: { isDeleted: false, status: 'Published' }
    });
    return prods.map(p => ({
      id: p.id,
      title: p.title || 'Untitled Product',
      description: p.description || '',
      originalPrice: p.price || 0,
      sellerId: p.userId,
      imageUrl: Array.isArray(p.productImage) && p.productImage.length > 0 
        ? (p.productImage[0].url || p.productImage[0].secure_url || '') 
        : 'https://images.unsplash.com/photo-1695048133142-1a20484d2569?w=500',
      acceptedOfferId: p.acceptedOfferId,
      acceptedOfferBuyerId: p.acceptedOfferBuyerId
    }));
  }

  async getProductById(id) {
    const p = await prisma.product.findUnique({
      where: { id }
    });
    if (!p) return null;
    return {
      id: p.id,
      title: p.title || 'Untitled Product',
      description: p.description || '',
      originalPrice: p.price || 0,
      sellerId: p.userId,
      imageUrl: Array.isArray(p.productImage) && p.productImage.length > 0 
        ? (p.productImage[0].url || p.productImage[0].secure_url || '') 
        : 'https://images.unsplash.com/photo-1695048133142-1a20484d2569?w=500',
      acceptedOfferId: p.acceptedOfferId,
      acceptedOfferBuyerId: p.acceptedOfferBuyerId
    };
  }

  // Offer helper methods
  async getOffers() {
    const offers = await prisma.productOffer.findMany({
      include: {
        buyer: { select: { name: true } },
        product: { select: { title: true, price: true, productImage: true } }
      },
      orderBy: { createdAt: 'desc' }
    });

    return offers.map(o => ({
      id: o.id,
      productId: o.productId,
      buyerId: o.buyerId,
      sellerId: o.sellerId,
      offerPrice: o.amount,
      counterPrice: o.counterAmount,
      status: o.status, // Maps to OfferStatus enum directly
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
      expiresAt: o.expiresAt,
      productTitle: o.product ? o.product.title : 'Unknown Product',
      productOriginalPrice: o.product ? o.product.price : 0,
      productImageUrl: o.product && Array.isArray(o.product.productImage) && o.product.productImage.length > 0
        ? (o.product.productImage[0].url || o.product.productImage[0].secure_url || '')
        : '',
      buyerName: o.buyer ? o.buyer.name : 'Unknown Buyer'
    }));
  }

  async getOfferById(id) {
    const o = await prisma.productOffer.findUnique({
      where: { id },
      include: {
        product: { select: { price: true } }
      }
    });
    if (!o) return null;
    return {
      id: o.id,
      productId: o.productId,
      buyerId: o.buyerId,
      sellerId: o.sellerId,
      offerPrice: o.amount,
      counterPrice: o.counterAmount,
      status: o.status,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
      expiresAt: o.expiresAt,
      productOriginalPrice: o.product ? o.product.price : 0
    };
  }

  async createOffer(offer) {
    const expiresAtDate = new Date(offer.expiresAt);
    const created = await prisma.productOffer.create({
      data: {
        productId: offer.productId,
        buyerId: offer.buyerId,
        sellerId: offer.sellerId,
        amount: parseFloat(offer.offerPrice),
        status: offer.status, // e.g. 'PENDING'
        expiresAt: expiresAtDate
      },
      include: {
        buyer: { select: { name: true } },
        product: { select: { title: true } }
      }
    });

    return {
      id: created.id,
      productId: created.productId,
      buyerId: created.buyerId,
      sellerId: created.sellerId,
      offerPrice: created.amount,
      status: created.status,
      createdAt: created.createdAt,
      expiresAt: created.expiresAt
    };
  }

  async updateOffer(id, updates) {
    const data = {};
    if (updates.status) {
      data.status = updates.status;
    }
    if (updates.offerPrice !== undefined) {
      data.amount = parseFloat(updates.offerPrice);
    }
    if (updates.counterPrice !== undefined) {
      data.counterAmount = updates.counterPrice !== null ? parseFloat(updates.counterPrice) : null;
    }
    if (updates.expiresAt) {
      data.expiresAt = new Date(updates.expiresAt);
    }

    // Capture standard timestamp transitions
    if (updates.status === 'ACCEPTED') {
      data.acceptedAt = new Date();
    } else if (updates.status === 'REJECTED') {
      data.rejectedAt = new Date();
      data.closedAt = new Date();
    } else if (updates.status === 'COUNTERED') {
      data.counteredAt = new Date();
    } else if (updates.status === 'EXPIRED') {
      data.expiredAt = new Date();
      data.closedAt = new Date();
    }

    const updated = await prisma.productOffer.update({
      where: { id },
      data,
      include: {
        product: { select: { title: true } }
      }
    });

    return {
      id: updated.id,
      productId: updated.productId,
      buyerId: updated.buyerId,
      sellerId: updated.sellerId,
      offerPrice: updated.amount,
      counterPrice: updated.counterAmount,
      status: updated.status,
      expiresAt: updated.expiresAt,
      productTitle: updated.product ? updated.product.title : 'Product'
    };
  }

  // Update accepted offer details in Product table
  async acceptOfferInProduct(productId, offerId, buyerId) {
    await prisma.product.update({
      where: { id: productId },
      data: {
        acceptedOfferId: offerId,
        acceptedOfferBuyerId: buyerId
      }
    });
  }

  // Reset accepted fields in Product table
  async clearAcceptedOfferInProduct(productId) {
    await prisma.product.update({
      where: { id: productId },
      data: {
        acceptedOfferId: null,
        acceptedOfferBuyerId: null
      }
    });
  }

  // Notifications helper methods (writes to real MongoDB notifications collection)
  async getNotifications(userId) {
    const all = await prisma.notifications.findMany({
      where: userId ? { receiverId: userId } : {},
      orderBy: { createdAt: 'desc' }
    });
    return all.map(n => ({
      id: n.id,
      userId: n.receiverId,
      title: n.title,
      body: n.body,
      type: n.type,
      createdAt: n.createdAt,
      read: n.read,
      data: n.data
    }));
  }

  async createNotification(notification) {
    const allowedTypes = ['MISSION', 'PAYMENT', 'REMINDER', 'SYSTEM', 'MESSAGE'];
    const dbType = allowedTypes.includes(notification.type) ? notification.type : 'SYSTEM';

    const finalData = notification.data || {};
    if (!allowedTypes.includes(notification.type) && notification.type) {
      finalData.customType = notification.type;
    }

    const created = await prisma.notifications.create({
      data: {
        receiverId: notification.userId,
        senderId: notification.senderId || '000000000000000000000000', // Default mock sender ObjectId if not provided
        title: notification.title,
        body: notification.body,
        type: dbType,
        priority: 'HIGH',
        data: finalData
      }
    });
    return {
      id: created.id,
      userId: created.receiverId,
      title: created.title,
      body: created.body,
      type: created.type,
      createdAt: created.createdAt,
      read: created.read,
      data: created.data
    };
  }

  // FCM tokens
  async registerToken(userId, token) {
    await prisma.user.update({
      where: { id: userId },
      data: { fcmToken: token }
    });
    return true;
  }

  async getTokens(userId) {
    const u = await prisma.user.findUnique({
      where: { id: userId },
      select: { fcmToken: true }
    });
    return u && u.fcmToken ? [u.fcmToken] : [];
  }
}

module.exports = new Database();
