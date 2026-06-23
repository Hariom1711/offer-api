const jwt = require('jsonwebtoken');
const db = require('../db');

const JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || '91431d9e9d942dc05cac596321567c220cc7deb530bd61ed7f720ba459195d995eb6e2b01e039e1a9e4cb1844b3cd827913d4418a419b658e7819fb8fd172bd1';

/**
 * Authentication middleware that supports:
 * 1. Bearer JWT tokens (identical to the client's official productServiceauth middleware)
 * 2. Fallback to developer-mode header/query param (X-User-Id or userId) to keep Swagger and Console testing running out-of-the-box.
 */
async function auth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    
    // Scenario A: Standard JWT authorization header is present
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      if (!token) {
        return res.status(401).json({ error: "You are not authorized! Token is missing." });
      }

      let decoded;
      try {
        decoded = jwt.verify(token, JWT_ACCESS_SECRET);
      } catch (err) {
        if (err.name === 'TokenExpiredError') {
          return res.status(401).json({ error: "Token has expired" });
        }
        return res.status(401).json({ error: "Invalid token" });
      }

      if (!decoded || !decoded.id) {
        return res.status(401).json({ error: "You are not authorized! Invalid payload." });
      }

      // Check if user exists in the database
      const user = await db.prisma.user.findUnique({
        where: { id: decoded.id }
      });

      if (!user) {
        return res.status(401).json({ error: "User not found!" });
      }

      if (user.userStatus === 'BLOCKED') {
        return res.status(403).json({ error: "Your account is blocked!" });
      }

      // Populate req.user just like their main auth middleware does
      req.user = {
        id: user.id,
        email: user.email,
        role: user.role,
        userStatus: user.userStatus,
        isVerified: user.isVerified
      };

      return next();
    }

    // Scenario B: Fallback testing header/query param (X-User-Id / userId)
    const testUserId = req.headers['x-user-id'] || req.query.userId;
    if (testUserId) {
      // Validate ObjectID format
      if (!/^[0-9a-fA-F]{24}$/.test(testUserId)) {
        return res.status(400).json({ error: "Invalid test userId format." });
      }

      const user = await db.prisma.user.findUnique({
        where: { id: testUserId }
      });

      if (!user) {
        return res.status(401).json({ error: "Test user not found!" });
      }

      if (user.userStatus === 'BLOCKED') {
        return res.status(403).json({ error: "Test account is blocked!" });
      }

      req.user = {
        id: user.id,
        email: user.email,
        role: user.role,
        userStatus: user.userStatus,
        isVerified: user.isVerified
      };

      return next();
    }

    // Scenario C: No credentials provided
    return res.status(401).json({ error: "Authentication credentials were not provided." });

  } catch (err) {
    next(err);
  }
}

/**
 * Optional authentication middleware: parses and validates token if present,
 * but allows anonymous requests to pass through.
 */
async function optionalAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    const testUserId = req.headers['x-user-id'] || req.query.userId;

    if ((authHeader && authHeader.startsWith('Bearer ')) || testUserId) {
      // Verify token/ID using required auth middleware logic
      return auth(req, res, next);
    }
    
    // No credentials provided, proceed as anonymous
    next();
  } catch (err) {
    // If optional auth fails, ignore errors and proceed as anonymous
    next();
  }
}

module.exports = {
  auth,
  optionalAuth
};
