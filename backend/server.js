
const express = require("express");
const cors = require("cors");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors({
  origin: process.env.FRONTEND_URL || "https://find-available-ticket.onrender.com",
  credentials: true
}));
app.use(express.json());

const sessions = new Map();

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

// Railway account login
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
        body: JSON.stringify({ mobile_number, password })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        success: false,
        message: "Railway login failed",
        details: data.message || "Authentication error"
      });
    }

    const token =
      data.token ||
      data.data?.token ||
      data.data?.access_token;

    if (!token) {
      return res.status(502).json({
        success: false,
        message: "Login response received but token format needs verification"
      });
    }

    const sessionId = crypto.randomUUID();
    sessions.set(sessionId, token);

    res.cookie("fat_session", sessionId, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      maxAge: 3600000
    });

    res.json({
      success: true,
      message: "Railway account connected"
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Railway API connection error"
    });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log("Find Available Ticket backend running");
});
