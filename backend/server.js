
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

app.use(express.json());

const sessions = new Map();

const SEAT_CLASSES = {
  "Shovon": "SHULOV",
  "Shovon Chair": "S_CHAIR",
  "Snigdha": "SNIGDHA",
  "AC Seat": "AC_S",
  "AC Berth": "AC_B"
};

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

async function railwayRequest(path, token, params = {}) {
  const url = new URL(API + path);

  Object.entries(params).forEach(([key, value]) => {
    url.searchParams.set(key, value);
  });

  const response = await fetch(url, {
    headers: {
      "Accept": "application/json",
      "Authorization": `Bearer ${token}`
    },
    signal: AbortSignal.timeout(25000)
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = new Error("Railway API request failed");
    error.status = response.status;
    throw error;
  }

  return data;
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

// CHECK LOGIN
app.get("/api/session", (req, res) => {
  res.json({
    success: true,
    loggedIn: !!getSession(req)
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
      `${API}/app/auth/sign-in`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify({
          mobile_number,
          password
        }),
        signal: AbortSignal.timeout(25000)
      }
    );

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      return res.status(401).json({
        success: false,
        message: "Railway login failed. Check account details."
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
      expiresAt: Date.now() + 60 * 60 * 1000
    });

    res.cookie("fat_session", sessionId, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      maxAge: 60 * 60 * 1000,
      path: "/"
    });

    res.json({
      success: true,
      message: "Railway account connected"
    });

  } catch (error) {
    console.error("LOGIN ERROR:", error.message);

    res.status(500).json({
      success: false,
      message: "Railway connection error"
    });
  }
});

// LOGOUT
app.post("/api/logout", (req, res) => {
  const cookie = req.headers.cookie || "";
  const match = cookie.match(/fat_session=([^;]+)/);

  if (match) sessions.delete(match[1]);

  res.clearCookie("fat_session", {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/"
  });

  res.json({ success: true });
});

// SEARCH AVAILABLE SEATS
app.post("/api/search", async (req, res) => {
  try {
    const session = getSession(req);

    if (!session) {
      return res.status(401).json({
        success: false,
        message: "Please connect your Railway account first"
      });
    }

    const { from, to, date, seatClass } = req.body;

    if (!from || !to || !date) {
      return res.status(400).json({
        success: false,
        message: "From, To and Date are required"
      });
    }

    if (from.trim().toLowerCase() === to.trim().toLowerCase()) {
      return res.status(400).json({
        success: false,
        message: "From and To must be different"
      });
    }

    const classes =
      !seatClass || seatClass === "Any Class"
        ? Object.entries(SEAT_CLASSES)
        : [[seatClass, SEAT_CLASSES[seatClass]]];

    if (classes.some(([name, code]) => !code)) {
      return res.status(400).json({
        success: false,
        message: "Invalid seat class"
      });
    }

    const results = new Map();

    // Search each requested class
    for (const [className, classCode] of classes) {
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

      for (const train of trains) {
        const seatTypes = train.seat_types || [];

        for (const seatType of seatTypes) {
          const tripId = seatType.trip_id;
          const routeId = seatType.trip_route_id;

          if (!tripId || !routeId) continue;

          const key = `${tripId}_${routeId}`;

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

          let availableSeats = [];

          for (const layout of layouts) {
            for (const row of (layout.layout || [])) {
              for (const seat of row) {
                if (Number(seat.seat_availability) === 1) {
                  availableSeats.push(seat.seat_number);
                }
              }
            }
          }

          // Only show seats that are actually available
          if (availableSeats.length > 0) {
            results.set(key, {
              trainName:
                train.trip_number ||
                train.train_name ||
                "Train",
              departureTime: train.departure_date_time || "",
              arrivalTime: train.arrival_date_time || "",
              seatClass:
                seatType.type || className,
              availableCount: availableSeats.length,
              availableSeats
            });
          }
        }
      }
    }

    const availableTrains = [...results.values()];

    res.json({
      success: true,
      total: availableTrains.length,
      message: availableTrains.length
        ? "Available seats found"
        : "No available seats found",
      availableTrains
    });

  } catch (error) {
    console.error("SEARCH ERROR:", error.message);

    if (error.status === 401) {
      return res.status(401).json({
        success: false,
        message: "Railway login expired. Please login again."
      });
    }

    res.status(502).json({
      success: false,
      message: "Live Railway search failed. Please try again.",
      errorCode: error.status || "NETWORK_ERROR"
    });
  }
});

// SERVER
app.listen(PORT, "0.0.0.0", () => {
  console.log(
    "Find Available Ticket backend running on port " + PORT
  );
});
