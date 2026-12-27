
const express = require("express");
const cors = require("cors");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors({
  origin: process.env.FRONTEND_URL ||
    "https://find-available-ticket.onrender.com",
  credentials: true
}));

app.use(express.json());

const sessions = new Map();

// HOME
app.get("/", (req, res) => {
  res.json({
    success: true,
    app: "Find Available Ticket",
    message: "Backend is running"
  });
});

// API STATUS
app.get("/api/status", (req, res) => {
  res.json({
    success: true,
    message: "Backend Connected"
  });
});

// RAILWAY LOGIN
app.post("/api/login", async (req, res) => {
  try {
    const { mobile_number, password } = req.body;

    if (!mobile_number || !password) {
      return res.status(400).json({
        success: false,
        message: "Mobile number and password required"
      });
    }

    const response = await fetch(
      "https://railspaapi.shohoz.com/v1.0/app/auth/sign-in",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify({
          mobile_number,
          password
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        success: false,
        message: "Railway login failed"
      });
    }

    const token =
      data.token ||
      data.data?.token ||
      data.data?.access_token;

    if (!token) {
      return res.status(502).json({
        success: false,
        message: "Railway token not found"
      });
    }

    const sessionId = crypto.randomUUID();

    sessions.set(sessionId, {
      token,
      createdAt: Date.now()
    });

    res.json({
      success: true,
      message: "Railway account connected",
      sessionId
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Railway connection error"
    });
  }
});

// TRAIN SEARCH
app.post("/api/search", async (req, res) => {
  try {
    const {
      from,
      to,
      date,
      seatClass
    } = req.body;

    if (!from || !to || !date) {
      return res.status(400).json({
        success: false,
        message: "From, To and Date are required"
      });
    }

    if (from.trim().toLowerCase() ===
        to.trim().toLowerCase()) {
      return res.status(400).json({
        success: false,
        message: "Departure and destination must be different"
      });
    }

    // Live railway availability integration
    // is not configured yet.

    return res.status(503).json({
      success: false,
      message: "Live seat availability is not configured",
      search: {
        from,
        to,
        date,
        seatClass: seatClass || "Any Class"
      },
      availableTrains: []
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Train search failed"
    });
  }
});

// SERVER
app.listen(PORT, "0.0.0.0", () => {
  console.log(
    "Find Available Ticket backend running on port " + PORT
  );
});
