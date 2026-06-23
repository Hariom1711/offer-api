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

  async markAsSale(productId, isSale) {
    let updated;
    if (isSale) {
      updated = await prisma.product.update({
        where: { id: productId },
        data: { isSale: true }
      });
    } else {
      // Auto-close competing offers when putting a product back online
      await prisma.productOffer.updateMany({
        where: {
          productId,
          status: { in: ['PENDING', 'COUNTERED', 'ACCEPTED'] }
        },
        data: {
          status: 'NOT_SELECTED',
          closedAt: new Date()
        }
      });
      updated = await prisma.product.update({
        where: { id: productId },
        data: {
          isSale: false,
          acceptedOfferId: null,
          acceptedOfferBuyerId: null
        }
      });
    }

    return {
      id: updated.id,
      title: updated.title || 'Untitled Product',
      description: updated.description || '',
      originalPrice: updated.price || 0,
      sellerId: updated.userId,
      imageUrl: Array.isArray(updated.productImage) && updated.productImage.length > 0 
        ? (updated.productImage[0].url || updated.productImage[0].secure_url || '') 
        : '',
      isSale: updated.isSale,
      acceptedOfferId: updated.acceptedOfferId,
      acceptedOfferBuyerId: updated.acceptedOfferBuyerId
    };
  }

  async myPaymentHistory(userId, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const take = skip + limit;

    // 1. Fetch Boost payments (from Payment model)
    const boostPayments = await prisma.payment.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take,
      include: {
        product: {
          select: {
            id: true,
            title: true,
            price: true,
          },
        },
      },
    });
    const boostCount = await prisma.payment.count({ where: { userId } });

    // 2. Fetch Product Orders (from ProductOrder model) where user is buyer or seller
    const productOrders = await prisma.productOrder.findMany({
      where: {
        OR: [
          { buyerId: userId },
          { sellerId: userId },
        ],
      },
      orderBy: { createdAt: "desc" },
      take,
      include: {
        product: {
          select: {
            id: true,
            title: true,
            price: true,
          },
        },
      },
    });
    const ordersCount = await prisma.productOrder.count({
      where: {
        OR: [
          { buyerId: userId },
          { sellerId: userId },
        ],
      },
    });

    // 3. Fetch Driver wallet transactions (from DriverWalletTransaction model)
    const driverTransactions = await prisma.driverWalletTransaction.findMany({
      where: { driverId: userId },
      orderBy: { createdAt: "desc" },
      take,
    });
    const driverCount = await prisma.driverWalletTransaction.count({
      where: { driverId: userId },
    });

    // 4. Fetch Seller payouts (from SellerPayout model)
    const sellerPayouts = await prisma.sellerPayout.findMany({
      where: { sellerId: userId },
      orderBy: { createdAt: "desc" },
      take,
      include: {
        product: {
          select: {
            id: true,
            title: true,
            price: true,
          },
        },
      },
    });
    const sellerPayoutCount = await prisma.sellerPayout.count({
      where: { sellerId: userId },
    });

    // Map each category to unified format
    const mappedBoosts = boostPayments.map(p => ({
      id: p.id,
      userId: p.userId || userId,
      amount: p.amount,
      isPaid: p.isPaid,
      paymentType: "Boost",
      paymentId: p.paymentId,
      provider: p.provider,
      productId: p.productId,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      product: p.product ? {
        id: p.product.id,
        title: p.product.title || "Boost Publication",
        price: p.product.price || 0
      } : null,
    }));

    const mappedOrders = productOrders.map(o => {
      const isBuyer = o.buyerId === userId;
      const isRefunded =
        o.status === "REFUNDED" ||
        o.paymentStatus === "REFUNDED";
      
      let paymentType = "Product Purchase";
      if (isRefunded) {
        paymentType = "Refund";
      } else if (isBuyer) {
        paymentType = "Product Purchase";
      } else {
        paymentType = "Product Sale";
      }

      return {
        id: o.id,
        userId: isBuyer ? o.buyerId : o.sellerId,
        amount: o.amount,
        isPaid: o.paymentStatus === "PAID",
        paymentType,
        paymentId: o.paymentTransactionId || o.id,
        provider: o.paymentProvider ? String(o.paymentProvider) : null,
        productId: o.productId,
        createdAt: o.createdAt,
        updatedAt: o.updatedAt,
        product: o.product ? {
          id: o.product.id,
          title: o.product.title || "Unknown Product",
          price: o.product.price || 0
        } : null,
      };
    });

    const mappedDrivers = driverTransactions.map(t => ({
      id: t.id,
      userId: t.driverId,
      amount: t.amount,
      isPaid: t.status === "COMPLETED",
      paymentType: "Commission",
      paymentId: t.reference || t.id,
      provider: t.provider,
      productId: null,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      product: null,
    }));

    const mappedPayouts = sellerPayouts.map(p => ({
      id: p.id,
      userId: p.sellerId,
      amount: p.amount,
      isPaid: p.status === "COMPLETED",
      paymentType: "Product Sale",
      paymentId: p.transactionId || p.id,
      provider: p.provider,
      productId: p.productId,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      product: p.product ? {
        id: p.product.id,
        title: p.product.title || "Unknown Product",
        price: p.product.price || 0
      } : null,
    }));

    // Combine and sort desc
    const combined = [
      ...mappedBoosts,
      ...mappedOrders,
      ...mappedDrivers,
      ...mappedPayouts,
    ];

    combined.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const paginated = combined.slice(skip, skip + limit);
    const total = boostCount + ordersCount + driverCount + sellerPayoutCount;

    return {
      data: paginated,
      meta: {
        page,
        limit,
        total,
        totalPage: Math.ceil(total / limit),
      },
    };
  }
}

module.exports = new Database();
