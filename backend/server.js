
const express = require("express");
const cors = require("cors");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;

const API = "https://railspaapi.shohoz.com/v1.0";

const FRONTEND =
  process.env.FRONTEND_URL ||
  "https://find-available-ticket.onrender.com";

app.use(cors({
  origin: FRONTEND,
  credentials: true
}));

app.use(express.json({ limit: "20kb" }));

const sessions = new Map();

const SEAT_CLASSES = {
  "Shovon": "SHULOV",
  "Shovon Chair": "S_CHAIR",
  "Snigdha": "SNIGDHA",
  "AC Seat": "AC_S",
  "AC Berth": "AC_B"
};

// SAFE API ERROR MESSAGE
function getSafeError(data) {
  if (!data || typeof data !== "object") {
    return "Railway API rejected the request";
  }

  const message =
    data.message ||
    data.msg ||
    data.error_description ||
    data.error;

  if (typeof message === "string") {
    return message.slice(0, 500);
  }

  if (Array.isArray(data.errors)) {
    return data.errors
      .map(item => typeof item === "string"
        ? item
        : item.message || item.msg || "Validation error")
      .join("; ")
      .slice(0, 500);
  }

  if (data.errors && typeof data.errors === "object") {
    return JSON.stringify(data.errors).slice(0, 500);
  }

  return "Railway API rejected the request";
}

// HOME
app.get("/", (req, res) => {
  res.json({
    success: true,
    app: "Find Available Ticket",
    message: "Backend is running"
  });
});

// STATUS
app.get("/api/status", (req, res) => {
  res.json({
    success: true,
    message: "Backend Connected"
  });
});

// SESSION
function getSession(req) {
  const cookie = req.headers.cookie || "";
  const match = cookie.match(/fat_session=([^;]+)/);

  if (!match) return null;

  const session = sessions.get(match[1]);

  if (!session || session.expiresAt < Date.now()) {
    sessions.delete(match[1]);
    return null;
  }

  return session;
}

app.get("/api/session", (req, res) => {
  res.json({
    success: true,
    loggedIn: !!getSession(req)
  });
});

// RAILWAY LOGIN
app.post("/api/login", async (req, res) => {
  console.log("LOGIN REQUEST STARTED");

  try {
    const { mobile_number, password } = req.body || {};

    if (!mobile_number || !password) {
      return res.status(400).json({
        success: false,
        message: "Mobile number and password required"
      });
    }

    console.log("Calling Railway authentication API");

    const response = await fetch(
      `${API}/app/auth/sign-in`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "User-Agent": "Mozilla/5.0"
        },
        body: JSON.stringify({
          mobile_number: String(mobile_number).trim(),
          password: String(password)
        }),
        signal: AbortSignal.timeout(25000)
      }
    );

    const raw = await response.text();

    let data = {};

    try {
      data = JSON.parse(raw);
    } catch {
      data = {};
    }

    console.log("RAILWAY HTTP STATUS:", response.status);

    if (!response.ok) {
      const safeMessage = getSafeError(data);

      console.log("LOGIN REJECTED:", {
        status: response.status,
        message: safeMessage,
        responseKeys: Object.keys(data)
      });

      return res.status(502).json({
        success: false,
        message: "Railway login rejected",
        details: safeMessage,
        railwayStatus: response.status
      });
    }

    const token =
      data.token ||
      data.data?.token ||
      data.data?.access_token;

    if (!token) {
      console.log("TOKEN NOT FOUND");

      return res.status(502).json({
        success: false,
        message: "Railway token not found"
      });
    }

    const sessionId = crypto.randomUUID();

    sessions.set(sessionId, {
      token,
      expiresAt: Date.now() + 60 * 60 * 1000
    });

    res.cookie("fat_session", sessionId, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      maxAge: 60 * 60 * 1000,
      path: "/"
    });

    console.log("RAILWAY LOGIN SUCCESS");

    return res.json({
      success: true,
      message: "Railway account connected"
    });

  } catch (error) {
    console.error("LOGIN ERROR:", error.name, error.message);

    return res.status(
      error.name === "TimeoutError" ? 504 : 500
    ).json({
      success: false,
      message: "Railway connection error",
      details: error.name
    });
  }
});

// LOGOUT
app.post("/api/logout", (req, res) => {
  const cookie = req.headers.cookie || "";
  const match = cookie.match(/fat_session=([^;]+)/);

  if (match) {
    sessions.delete(match[1]);
  }

  res.clearCookie("fat_session", {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/"
  });

  res.json({
    success: true,
    message: "Logged out"
  });
});

// RAILWAY API REQUEST
async function railwayRequest(path, token, params = {}) {
  const url = new URL(API + path);

  Object.entries(params).forEach(([key, value]) => {
    url.searchParams.set(key, value);
  });

  const response = await fetch(url, {
    headers: {
      "Accept": "application/json",
      "Authorization": `Bearer ${token}`,
      "User-Agent": "Mozilla/5.0"
    },
    signal: AbortSignal.timeout(25000)
  });

  const raw = await response.text();

  let data = {};

  try {
    data = JSON.parse(raw);
  } catch {
    data = {};
  }

  if (!response.ok) {
    const error = new Error(getSafeError(data));
    error.status = response.status;
    throw error;
  }

  return data;
}

// SEARCH AVAILABLE SEATS
app.post("/api/search", async (req, res) => {
  console.log("TRAIN SEARCH STARTED");

  try {
    const session = getSession(req);

    if (!session) {
      return res.status(401).json({
        success: false,
        message: "Please connect your Railway account first"
      });
    }

    const { from, to, date, seatClass } = req.body || {};

    if (!from || !to || !date) {
      return res.status(400).json({
        success: false,
        message: "From, To and Date are required"
      });
    }

    if (from.trim().toLowerCase() === to.trim().toLowerCase()) {
      return res.status(400).json({
        success: false,
        message: "Stations must be different"
      });
    }

    const classes =
      !seatClass || seatClass === "Any Class"
        ? Object.entries(SEAT_CLASSES)
        : SEAT_CLASSES[seatClass]
          ? [[seatClass, SEAT_CLASSES[seatClass]]]
          : null;

    if (!classes) {
      return res.status(400).json({
        success: false,
        message: "Invalid seat class"
      });
    }

    const results = new Map();

    for (const [className, classCode] of classes) {
      console.log("SEARCHING:", className);

      const searchData = await railwayRequest(
        "/app/bookings/search-trips-v2",
        session.token,
        {
          from_city: from.trim(),
          to_city: to.trim(),
          date_of_journey: date,
          seat_class: classCode
        }
      );

      const trains = searchData.data?.trains || [];

      console.log("TRAINS FOUND:", trains.length);

      for (const train of trains) {
        for (const seatType of (train.seat_types || [])) {
          const tripId = seatType.trip_id;
          const routeId = seatType.trip_route_id;

          if (!tripId || !routeId) continue;

          const key = `${tripId}_${routeId}_${classCode}`;

          if (results.has(key)) continue;

          const layoutData = await railwayRequest(
            "/app/bookings/seat-layout",
            session.token,
            {
              trip_id: tripId,
              trip_route_id: routeId
            }
          );

          const layouts =
            layoutData.data?.seatLayout || [];

          const availableSeats = [];

          for (const layout of layouts) {
            for (const row of (layout.layout || [])) {
              for (const seat of row) {
                if (Number(seat.seat_availability) === 1) {
                  availableSeats.push(seat.seat_number);
                }
              }
            }
          }

          if (availableSeats.length > 0) {
            results.set(key, {
              trainName:
                train.trip_number ||
                train.train_name ||
                "Train",
              departureTime:
                train.departure_date_time || "",
              arrivalTime:
                train.arrival_date_time || "",
              seatClass: className,
              availableCount: availableSeats.length,
              availableSeats
            });
          }
        }
      }
    }

    const availableTrains = [...results.values()];

    console.log("AVAILABLE TRAINS:", availableTrains.length);

    return res.json({
      success: true,
      total: availableTrains.length,
      message: availableTrains.length
        ? "Available seats found"
        : "No available seats found",
      availableTrains
    });

  } catch (error) {
    console.error("SEARCH ERROR:", error.status || "", error.message);

    return res.status(502).json({
      success: false,
      message: "Live Railway search failed",
      details: error.message
    });
  }
});

// SERVER
app.listen(PORT, "0.0.0.0", () => {
  console.log(
    "Find Available Ticket backend running on port " + PORT
  );
});
