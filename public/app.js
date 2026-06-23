const API_BASE = 'http://localhost:5000/api';

// Global state
let currentBuyerId = '';
let currentSellerId = '';
let activeOfferIdForCounter = null;
let activeProductIdForOffer = null;

// DOM Elements
const selectBuyer = document.getElementById('select-buyer');
const selectSeller = document.getElementById('select-seller');
const btnResetDb = document.getElementById('btn-reset-db');
const btnTimeTravel = document.getElementById('btn-time-travel');
const timeHours = document.getElementById('time-hours');

const buyerProductsList = document.getElementById('buyer-products-list');
const buyerOffersList = document.getElementById('buyer-offers-list');
const sellerOffersList = document.getElementById('seller-offers-list');
const notificationsList = document.getElementById('notifications-list');

const tabBtns = document.querySelectorAll('.tab-btn');
const tabContents = document.querySelectorAll('.tab-content');
const dbCollectionSelect = document.getElementById('db-collection-select');
const btnRefreshDb = document.getElementById('btn-refresh-db');
const rawDbContent = document.getElementById('raw-db-content');

// Modals
const counterModal = document.getElementById('counter-modal');
const inputCounterPrice = document.getElementById('input-counter-price');
const modalOfferSummary = document.getElementById('modal-offer-summary');
const btnModalCancel = document.getElementById('btn-modal-cancel');
const btnModalSubmit = document.getElementById('btn-modal-submit');

const makeOfferModal = document.getElementById('make-offer-modal');
const offerModalProdTitle = document.getElementById('offer-modal-prod-title');
const offerModalProdPrice = document.getElementById('offer-modal-prod-price');
const inputOfferPrice = document.getElementById('input-offer-price');
const selectExpiration = document.getElementById('select-expiration');
const btnMakeOfferCancel = document.getElementById('btn-make-offer-cancel');
const btnMakeOfferSubmit = document.getElementById('btn-make-offer-submit');

// Init
document.addEventListener('DOMContentLoaded', async () => {
  setupEventListeners();
  await loadUsers();
  loadAll();
  
  // Poll notifications every 5 seconds
  setInterval(loadNotifications, 5000);
});

function setupEventListeners() {
  // Select active buyer
  selectBuyer.addEventListener('change', (e) => {
    currentBuyerId = e.target.value;
    loadBuyerProducts();
    loadBuyerOffers();
  });

  // Select active seller
  selectSeller.addEventListener('change', (e) => {
    currentSellerId = e.target.value;
    loadSellerOffers();
  });

  // DB actions
  btnResetDb.addEventListener('click', async () => {
    if (confirm("Are you sure you want to reset the database to default state?")) {
      const res = await fetch(`${API_BASE}/dev/reset`, { method: 'POST' });
      if (res.ok) {
        alert("Database reset successfully!");
        loadAll();
      }
    }
  });

  btnTimeTravel.addEventListener('click', async () => {
    const hours = timeHours.value;
    const res = await fetch(`${API_BASE}/dev/time-travel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hoursForward: parseInt(hours) })
    });
    if (res.ok) {
      const data = await res.json();
      alert(`Time fast-forwarded by ${hours} hours! Expired offers count: ${data.expiredCount}`);
      loadAll();
    }
  });

  // Tab buttons
  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      tabBtns.forEach(b => b.classList.remove('active'));
      tabContents.forEach(c => c.classList.remove('active'));
      
      btn.classList.add('active');
      const tabId = `tab-${btn.getAttribute('data-tab')}`;
      document.getElementById(tabId).classList.add('active');
      
      if (btn.getAttribute('data-tab') === 'raw-db') {
        loadRawDb();
      }
    });
  });

  dbCollectionSelect.addEventListener('change', loadRawDb);
  btnRefreshDb.addEventListener('click', loadRawDb);

  // Counter Modal
  btnModalCancel.addEventListener('click', () => {
    counterModal.classList.remove('active');
    activeOfferIdForCounter = null;
  });

  btnModalSubmit.addEventListener('click', async () => {
    const price = inputCounterPrice.value;
    if (!price) return alert("Please enter counter price");
    
    const res = await fetch(`${API_BASE}/offers/${activeOfferIdForCounter}/counter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ counterPrice: parseFloat(price) })
    });

    if (res.ok) {
      counterModal.classList.remove('active');
      activeOfferIdForCounter = null;
      loadAll();
    } else {
      const err = await res.json();
      alert(`Error: ${err.error}`);
    }
  });

  // Make Offer Modal
  btnMakeOfferCancel.addEventListener('click', () => {
    makeOfferModal.classList.remove('active');
    activeProductIdForOffer = null;
  });

  btnMakeOfferSubmit.addEventListener('click', async () => {
    const price = inputOfferPrice.value;
    const expires = selectExpiration.value;
    if (!price) return alert("Please enter offer price");

    const res = await fetch(`${API_BASE}/offers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        productId: activeProductIdForOffer,
        buyerId: currentBuyerId,
        offerPrice: parseFloat(price),
        expirationHours: parseInt(expires)
      })
    });

    if (res.ok) {
      makeOfferModal.classList.remove('active');
      activeProductIdForOffer = null;
      loadAll();
    } else {
      const err = await res.json();
      alert(`Error: ${err.error}`);
    }
  });
}

function loadAll() {
  loadBuyerProducts();
  loadBuyerOffers();
  loadSellerOffers();
  loadNotifications();
  loadRawDb();
}

async function loadUsers() {
  try {
    const res = await fetch(`${API_BASE}/dev/users`);
    if (!res.ok) throw new Error("Failed to load users");
    const users = await res.json();
    
    // Clear select boxes
    selectBuyer.innerHTML = '';
    selectSeller.innerHTML = '';
    
    if (users.length === 0) {
      const opt = document.createElement('option');
      opt.textContent = "No users found in database";
      selectBuyer.appendChild(opt);
      selectSeller.appendChild(opt.cloneNode(true));
      return;
    }
    
    users.forEach(u => {
      const opt = document.createElement('option');
      opt.value = u.id;
      opt.textContent = `${u.name || 'Unnamed'} (${u.role})`;
      
      selectBuyer.appendChild(opt.cloneNode(true));
      selectSeller.appendChild(opt);
    });
    
    // Default selection
    if (!currentBuyerId && users.length > 0) {
      currentBuyerId = users[0].id;
      selectBuyer.value = currentBuyerId;
    }
    if (!currentSellerId && users.length > 0) {
      // Find an admin user or fallback
      const seller = users.find(u => u.role === 'ADMIN' || u.role === 'SUPER_ADMIN') || users[1] || users[0];
      currentSellerId = seller.id;
      selectSeller.value = currentSellerId;
    }
  } catch (error) {
    console.error("Error loading users:", error);
  }
}

// ----------------------------------------------------
// BUYER ACTIONS
// ----------------------------------------------------

async function loadBuyerProducts() {
  buyerProductsList.innerHTML = '<div>Loading products...</div>';
  
  try {
    const res = await fetch(`${API_BASE}/products?userId=${currentBuyerId}`);
    if (!res.ok) throw new Error("Failed to load products");
    const products = await res.json();
    
    buyerProductsList.innerHTML = '';
    
    products.forEach(prod => {
      const card = document.createElement('div');
      card.className = 'product-card';
      
      const priceDisplay = prod.hasAcceptedOffer 
        ? `<span class="original-strike">${prod.originalPrice}€</span>
           <span class="price-tag text-success">${prod.price}€</span>
           <span class="negotiated-badge">Negotiated</span>`
        : `<span class="price-tag">${prod.originalPrice}€</span>`;
        
      card.innerHTML = `
        <img class="product-img" src="${prod.imageUrl}" alt="${prod.title}">
        <div class="product-info">
          <div>
            <h4>${prod.title}</h4>
          </div>
          <div class="product-price-section">
            <div>${priceDisplay}</div>
            <button class="btn btn-primary btn-mini btn-make-offer" data-id="${prod.id}" data-title="${prod.title}" data-price="${prod.price}" ${prod.hasAcceptedOffer ? 'disabled' : ''}>
              ${prod.hasAcceptedOffer ? 'Offer Accepted' : 'Make Offer'}
            </button>
          </div>
        </div>
      `;
      
      buyerProductsList.appendChild(card);
    });

    // Attach click events to Make Offer buttons
    document.querySelectorAll('.btn-make-offer').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const prodId = btn.getAttribute('data-id');
        const title = btn.getAttribute('data-title');
        const price = btn.getAttribute('data-price');
        
        openMakeOfferModal(prodId, title, price);
      });
    });
  } catch (error) {
    buyerProductsList.innerHTML = `<div class="error-text">${error.message}</div>`;
  }
}

function openMakeOfferModal(prodId, title, price) {
  activeProductIdForOffer = prodId;
  offerModalProdTitle.textContent = title;
  offerModalProdPrice.textContent = `Original Price: ${price}€`;
  inputOfferPrice.value = Math.round(parseFloat(price) * 0.85); // Suggest 15% discount
  makeOfferModal.classList.add('active');
}

async function loadBuyerOffers() {
  buyerOffersList.innerHTML = '';
  
  try {
    const res = await fetch(`${API_BASE}/offers?buyerId=${currentBuyerId}`);
    if (!res.ok) throw new Error("Failed to load offers");
    const offers = await res.json();
    
    if (offers.length === 0) {
      buyerOffersList.innerHTML = '<div class="empty-state">No offers made yet.</div>';
      return;
    }
    
    offers.forEach(offer => {
      const card = document.createElement('div');
      card.className = 'offer-card';
      
      const timeRemaining = formatTimeRemaining(offer.expiresAt);
      
      let actionButtons = '';
      if (offer.status === 'COUNTERED') {
        actionButtons = `
          <div class="offer-actions">
            <button class="btn btn-success btn-mini btn-accept-counter" data-id="${offer.id}">Accept Counter</button>
            <button class="btn btn-danger btn-mini btn-reject-counter" data-id="${offer.id}">Reject Counter</button>
          </div>
        `;
      }
      
      const priceText = offer.status === 'COUNTERED'
        ? `Offered: <strong>${offer.offerPrice}€</strong> | Counter: <strong class="text-accent">${offer.counterPrice}€</strong>`
        : `Offered: <strong>${offer.offerPrice}€</strong>`;

      card.innerHTML = `
        <div class="offer-header">
          <div class="offer-title">
            <h4>${offer.productTitle}</h4>
            <span>ID: ${offer.id}</span>
          </div>
          <span class="status-label status-${offer.status}">${offer.status}</span>
        </div>
        <div class="offer-pricing">
          <div>${priceText}</div>
        </div>
        ${offer.status === 'PENDING' || offer.status === 'COUNTERED' ? `
          <div class="time-warning">
            ⏱️ Expires in: ${timeRemaining}
          </div>
        ` : ''}
        ${actionButtons}
      `;
      
      buyerOffersList.appendChild(card);
    });

    // Attach button listeners
    document.querySelectorAll('.btn-accept-counter').forEach(btn => {
      btn.addEventListener('click', () => handleCounterResponse(btn.getAttribute('data-id'), 'accept'));
    });
    document.querySelectorAll('.btn-reject-counter').forEach(btn => {
      btn.addEventListener('click', () => handleCounterResponse(btn.getAttribute('data-id'), 'reject'));
    });

  } catch (error) {
    buyerOffersList.innerHTML = `<div class="error-text">${error.message}</div>`;
  }
}

async function handleCounterResponse(offerId, action) {
  const res = await fetch(`${API_BASE}/offers/${offerId}/counter/${action}`, { method: 'POST' });
  if (res.ok) {
    loadAll();
  } else {
    const err = await res.json();
    alert(`Error: ${err.error}`);
  }
}

// ----------------------------------------------------
// SELLER ACTIONS
// ----------------------------------------------------

async function loadSellerOffers() {
  sellerOffersList.innerHTML = '';
  
  try {
    const res = await fetch(`${API_BASE}/offers?sellerId=${currentSellerId}`);
    if (!res.ok) throw new Error("Failed to load seller offers");
    const offers = await res.json();
    
    if (offers.length === 0) {
      sellerOffersList.innerHTML = '<div class="empty-state">No incoming offers.</div>';
      return;
    }
    
    offers.forEach(offer => {
      const card = document.createElement('div');
      card.className = 'offer-card';
      
      const timeRemaining = formatTimeRemaining(offer.expiresAt);
      
      let actionButtons = '';
      if (offer.status === 'PENDING') {
        actionButtons = `
          <div class="offer-actions">
            <button class="btn btn-success btn-mini btn-accept-offer" data-id="${offer.id}">Accept</button>
            <button class="btn btn-danger btn-mini btn-reject-offer" data-id="${offer.id}">Reject</button>
            <button class="btn btn-secondary btn-mini btn-counter-offer" data-id="${offer.id}" data-original="${offer.productOriginalPrice}" data-offered="${offer.offerPrice}">Counter</button>
          </div>
        `;
      }
      
      const priceText = offer.status === 'COUNTERED'
        ? `Offered: <strong>${offer.offerPrice}€</strong> | Your Counter: <strong class="text-accent">${offer.counterPrice}€</strong>`
        : `Offered: <strong>${offer.offerPrice}€</strong> (Original: ${offer.productOriginalPrice}€)`;

      card.innerHTML = `
        <div class="offer-header">
          <div class="offer-title">
            <h4>${offer.productTitle}</h4>
            <span>From: ${offer.buyerName} (${offer.buyerId})</span>
          </div>
          <span class="status-label status-${offer.status}">${offer.status}</span>
        </div>
        <div class="offer-pricing">
          <div>${priceText}</div>
        </div>
        ${offer.status === 'PENDING' || offer.status === 'COUNTERED' ? `
          <div class="time-warning">
            ⏱️ Expires in: ${timeRemaining}
          </div>
        ` : ''}
        ${actionButtons}
      `;
      
      sellerOffersList.appendChild(card);
    });

    // Attach actions
    document.querySelectorAll('.btn-accept-offer').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const res = await fetch(`${API_BASE}/offers/${id}/accept`, { method: 'POST' });
        if (res.ok) loadAll();
      });
    });

    document.querySelectorAll('.btn-reject-offer').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const res = await fetch(`${API_BASE}/offers/${id}/reject`, { method: 'POST' });
        if (res.ok) loadAll();
      });
    });

    document.querySelectorAll('.btn-counter-offer').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const orig = btn.getAttribute('data-original');
        const offered = btn.getAttribute('data-offered');
        
        activeOfferIdForCounter = id;
        modalOfferSummary.textContent = `Original Price: ${orig}€ | Offered Price: ${offered}€`;
        inputCounterPrice.value = Math.round((parseFloat(orig) + parseFloat(offered)) / 2); // Suggest midpoint
        counterModal.classList.add('active');
      });
    });

  } catch (error) {
    sellerOffersList.innerHTML = `<div class="error-text">${error.message}</div>`;
  }
}

// ----------------------------------------------------
// NOTIFICATION & TELEMETRY
// ----------------------------------------------------

async function loadNotifications() {
  try {
    const res = await fetch(`${API_BASE}/notifications`);
    if (!res.ok) throw new Error();
    const notifs = await res.json();
    
    notificationsList.innerHTML = '';
    
    if (notifs.length === 0) {
      notificationsList.innerHTML = '<div class="empty-state">No notifications generated yet.</div>';
      return;
    }
    
    notifs.forEach(n => {
      const card = document.createElement('div');
      card.className = `notif-card type-${n.type}`;
      
      const timeStr = new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      
      card.innerHTML = `
        <div class="notif-header">
          <span>🔔 ${n.title} (To: ${n.userId})</span>
          <span class="notif-time">${timeStr}</span>
        </div>
        <div class="notif-body">${n.body}</div>
        <div class="notif-payload">Payload: ${JSON.stringify(n.data)}</div>
      `;
      notificationsList.appendChild(card);
    });
  } catch (error) {
    notificationsList.innerHTML = '<div class="error-text">Failed to fetch notifications feed.</div>';
  }
}

async function loadRawDb() {
  if (!dbCollectionSelect) return;
  const collection = dbCollectionSelect.value;
  rawDbContent.textContent = 'Loading data...';
  
  try {
    const res = await fetch(`${API_BASE}/offers`); // Load full server status
    // Actually let's load all collections by querying dev endpoint or parsing full db
    // Let's implement a quick mock/dev fetch if needed, or query specifically.
    // To make it easy, we'll fetch the collections from server.js
    // Let's do a generic GET /api/dev/db?collection=
    const res2 = await fetch(`${API_BASE}/dev/db?collection=${collection}`);
    if (res2.ok) {
      const data = await res2.json();
      rawDbContent.textContent = JSON.stringify(data, null, 2);
    } else {
      rawDbContent.textContent = 'Error loading collection data.';
    }
  } catch (e) {
    rawDbContent.textContent = 'Connection error.';
  }
}

// ----------------------------------------------------
// UTILITIES
// ----------------------------------------------------

function formatTimeRemaining(expiresAtStr) {
  const expiresAt = new Date(expiresAtStr);
  const now = new Date();
  const diffMs = expiresAt - now;
  
  if (diffMs <= 0) return 'Expired';
  
  const diffHrs = Math.floor(diffMs / (1000 * 60 * 60));
  const diffMins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
  
  return `${diffHrs}h ${diffMins}m`;
}
