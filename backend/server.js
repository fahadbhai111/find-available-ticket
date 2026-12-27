
const express = require("express");
const cors = require("cors");
const crypto = require("crypto");

const app = express();

app.use(express.json());

app.use(cors({
  origin: process.env.FRONTEND_URL,
  credentials: true
}));

const BASE = "https://railspaapi.shohoz.com/v1.0";
const sessions = new Map();

const DEVICE_ID = crypto.randomUUID();

async function railwayRequest(path, options = {}) {
  const response = await fetch(BASE + path, {
    ...options,
    headers: {
      "Accept": "application/json",
      "Content-Type": "application/json",
      "Origin": "https://eticket.railway.gov.bd",
      "Referer": "https://eticket.railway.gov.bd/",
      ...(options.headers || {})
    }
  });

  const data = await response.json().catch(() => ({}));

  return {
    status: response.status,
    data
  };
}

function getSession(req) {
  const id = req.headers["x-session-id"];
  return id ? sessions.get(id) : null;
}

app.get("/", (req, res) => {
  res.json({
    success: true,
    app: "Find Available Ticket",
    message: "Backend is running"
  });
});

app.get("/api/status", (req, res) => {
  res.json({
    success: true,
    message: "Backend Connected"
  });
});

// LOGIN
app.post("/api/login", async (req, res) => {
  try {
    const { mobile_number, password } = req.body;

    if (!mobile_number || !password) {
      return res.status(400).json({
        success: false,
        message: "Mobile number and password required"
      });
    }

    const result = await railwayRequest(
      "/web/auth/sign-in",
      {
        method: "POST",
        body: JSON.stringify({
          mobile_number,
          password
        })
      }
    );

    if (result.status !== 200) {
      console.log("RAILWAY LOGIN ERROR:", {
        status: result.status,
        error: result.data.error,
        extra: result.data.extra
      });

      return res.status(result.status).json({
        success: false,
        message: "Railway login rejected",
        railway_status: result.status,
        error: result.data.error || null,
        extra: result.data.extra || null
      });
    }

    const token =
      result.data.token ||
      result.data.data?.token ||
      result.data.data?.access_token;

    if (!token) {
      return res.status(502).json({
        success: false,
        message: "Railway token not found"
      });
    }

    const sessionId = crypto.randomUUID();

    sessions.set(sessionId, {
      token,
      deviceId: DEVICE_ID,
      deviceKey:
        result.data["x-device-key"] ||
        result.data.data?.["x-device-key"] ||
        null
    });

    res.json({
      success: true,
      session_id: sessionId,
      message: "Login successful"
    });

  } catch (error) {
    console.error("LOGIN ERROR:", error.message);

    res.status(500).json({
      success: false,
      message: "Backend login error"
    });
  }
});

// SESSION
app.get("/api/session", (req, res) => {
  const session = getSession(req);

  res.json({
    success: !!session
  });
});

// LOGOUT
app.post("/api/logout", (req, res) => {
  const id = req.headers["x-session-id"];

  if (id) sessions.delete(id);

  res.json({
    success: true,
    message: "Logged out"
  });
});

// SEARCH
app.post("/api/search", async (req, res) => {
  try {
    const session = getSession(req);

    if (!session) {
      return res.status(401).json({
        success: false,
        message: "Please login first"
      });
    }

    const { from, to, date, seat_class } = req.body;

    if (!from || !to || !date) {
      return res.status(400).json({
        success: false,
        message: "Journey information missing"
      });
    }

    const params = new URLSearchParams({
      from_city: from,
      to_city: to,
      date_of_journey: date,
      seat_class: seat_class || "S_CHAIR"
    });

    const headers = {
      Authorization: `Bearer ${session.token}`,
      "x-device-id": session.deviceId,
      ...(session.deviceKey
        ? { "x-device-key": session.deviceKey }
        : {})
    };

    const result = await railwayRequest(
      `/web/bookings/search-trips-v2?${params}`,
      { headers }
    );

    if (result.status !== 200) {
      return res.status(result.status).json({
        success: false,
        message: "Train search failed",
        railway_status: result.status
      });
    }

    const trains = result.data.data?.trains || [];

    res.json({
      success: true,
      total: trains.length,
      trains
    });

  } catch (error) {
    console.error("SEARCH ERROR:", error.message);

    res.status(500).json({
      success: false,
      message: "Search failed"
    });
  }
});

const PORT = process.env.PORT || 10000;

app.listen(PORT, "0.0.0.0", () => {
  console.log("Find Available Ticket Backend running:", PORT);
});
