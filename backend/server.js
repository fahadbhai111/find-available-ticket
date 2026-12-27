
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

const SEAT_AVAILABILITY = {
  AVAILABLE: 1,
  IN_PROCESS: 2
};

const COACH_ORDER = [
  "KA", "KHA", "GA", "GHA", "UMA", "CHA",
  "SCHA", "JA", "JHA", "NEO", "TA", "THA",
  "DA", "DHA", "TO", "THO", "DOA", "DANT",
  "XTR1", "XTR2", "XTR3", "XTR4", "XTR5", "SLR"
];

const COACH_INDEX = Object.fromEntries(
  COACH_ORDER.map((name, index) => [name, index])
);

// ===============================
// RAILWAY API REQUEST
// ===============================

async function railwayRequest(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);

  try {
    const response = await fetch(BASE + path, {
      ...options,
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Origin: "https://eticket.railway.gov.bd",
        Referer: "https://eticket.railway.gov.bd/",
        ...(options.headers || {})
      }
    });

    const data = await response.json().catch(() => ({}));

    return {
      status: response.status,
      data
    };
  } finally {
    clearTimeout(timer);
  }
}

// ===============================
// SESSION
// ===============================

function getSession(req) {
  const id = req.headers["x-session-id"];
  return id ? sessions.get(id) : null;
}

// ===============================
// SEAT SORTING
// ===============================

function sortSeatNumber(seat) {
  const parts = String(seat).split("-");
  const coach = parts[0];

  const coachOrder =
    COACH_INDEX[coach] ?? COACH_ORDER.length + 1;

  const coachFallback =
    COACH_INDEX[coach] === undefined ? coach : "";

  if (parts.length === 2) {
    const number = Number(parts[1]);

    return [
      coachOrder,
      coachFallback,
      Number.isFinite(number) ? number : 0,
      Number.isFinite(number) ? "" : parts[1]
    ];
  }

  if (parts.length === 3) {
    const number = Number(parts[2]);

    return [
      coachOrder,
      coachFallback,
      Number.isFinite(number) ? number : 0,
      parts[1]
    ];
  }

  return [
    COACH_ORDER.length + 1,
    String(seat),
    0,
    ""
  ];
}

function compareSeats(a, b) {
  const x = sortSeatNumber(a);
  const y = sortSeatNumber(b);

  for (let i = 0; i < x.length; i++) {
    if (x[i] < y[i]) return -1;
    if (x[i] > y[i]) return 1;
  }

  return 0;
}

// ===============================
// SEAT LAYOUT API
// ===============================

async function getSeatLayout(token, tripId, tripRouteId) {
  const params = new URLSearchParams({
    trip_id: String(tripId),
    trip_route_id: String(tripRouteId)
  });

  const result = await railwayRequest(
    `/app/bookings/seat-layout?${params}`,
    {
      headers: {
        Authorization: `Bearer ${token}`
      }
    }
  );

  if (result.status === 401) {
    throw new Error("Token expired or unauthorized");
  }

  if (result.status === 422) {
    return {
      is_422: true,
      available_count: 0,
      booking_process_count: 0,
      available_seats: [],
      booking_process_seats: [],
      error_info: result.data
    };
  }

  if (result.status !== 200) {
    return {
      is_422: false,
      error: true,
      railway_status: result.status,
      available_count: 0,
      booking_process_count: 0,
      available_seats: [],
      booking_process_seats: []
    };
  }

  const layouts = result.data?.data?.seatLayout || [];

  const seats = [];

  for (const layout of layouts) {
    for (const row of layout.layout || []) {
      for (const seat of row || []) {
        seats.push(seat);
      }
    }
  }

  const availableSeats = seats
    .filter(seat =>
      Number(seat.seat_availability) ===
      SEAT_AVAILABILITY.AVAILABLE
    )
    .map(seat => seat.seat_number)
    .filter(Boolean)
    .sort(compareSeats);

  const bookingSeats = seats
    .filter(seat =>
      Number(seat.seat_availability) ===
        SEAT_AVAILABILITY.IN_PROCESS &&
      [1, 2, 3].includes(Number(seat.ticket_type))
    )
    .map(seat => seat.seat_number)
    .filter(Boolean)
    .sort(compareSeats);

  return {
    is_422: false,
    available_count: availableSeats.length,
    booking_process_count: bookingSeats.length,
    available_seats: availableSeats,
    booking_process_seats: bookingSeats
  };
}

// ===============================
// HOME
// ===============================

app.get("/", (req, res) => {
  res.json({
    success: true,
    app: "Find Available Ticket",
    message: "Backend is running"
  });
});

// ===============================
// STATUS
// ===============================

app.get("/api/status", (req, res) => {
  res.json({
    success: true,
    message: "Backend Connected"
  });
});

// ===============================
// LOGIN
// ===============================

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
      "/app/auth/sign-in",
      {
        method: "POST",
        body: JSON.stringify({
          mobile_number,
          password
        })
      }
    );

    if (result.status !== 200) {
      console.log("RAILWAY LOGIN FAILED:", {
        status: result.status,
        error: result.data?.error,
        extra: result.data?.extra
      });

      return res.status(result.status).json({
        success: false,
        message: "Railway login rejected",
        railway_status: result.status,
        error: result.data?.error || null,
        extra: result.data?.extra || null
      });
    }

    const token =
      result.data?.data?.token ||
      result.data?.data?.access_token ||
      result.data?.token;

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

    console.log("Railway login successful");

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

// ===============================
// SESSION CHECK
// ===============================

app.get("/api/session", (req, res) => {
  const session = getSession(req);

  res.json({
    success: !!session
  });
});

// ===============================
// LOGOUT
// ===============================

app.post("/api/logout", (req, res) => {
  const id = req.headers["x-session-id"];

  if (id) {
    sessions.delete(id);
  }

  res.json({
    success: true,
    message: "Logged out"
  });
});

// ===============================
// TRAIN SEARCH + SEAT AVAILABILITY
// ===============================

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

    // Train search
    const searchResult = await railwayRequest(
      `/app/bookings/search-trips-v2?${params}`,
      {
        headers: {
          Authorization: `Bearer ${session.token}`
        }
      }
    );

    if (searchResult.status === 401) {
      sessions.delete(req.headers["x-session-id"]);

      return res.status(401).json({
        success: false,
        message: "Token expired. Please login again."
      });
    }

    if (searchResult.status !== 200) {
      return res.status(searchResult.status).json({
        success: false,
        message: "Train search failed",
        railway_status: searchResult.status,
        error: searchResult.data?.error || null,
        extra: searchResult.data?.extra || null
      });
    }

    const trains = searchResult.data?.data?.trains || [];

    if (!trains.length) {
      return res.json({
        success: true,
        total: 0,
        trains: [],
        message: "No trains found"
      });
    }

    const output = [];

    // Fetch seat layout for each train and seat type
    for (const train of trains) {
      const seatTypes = [];

      for (const seatType of train.seat_types || []) {
        try {
          const seatResult = await getSeatLayout(
            session.token,
            seatType.trip_id,
            seatType.trip_route_id
          );

          seatTypes.push({
            type: seatType.type,
            ...seatResult
          });

        } catch (error) {
          if (
            error.message.includes("Token expired") ||
            error.message.includes("unauthorized")
          ) {
            sessions.delete(req.headers["x-session-id"]);

            return res.status(401).json({
              success: false,
              message: "Token expired. Please login again."
            });
          }

          seatTypes.push({
            type: seatType.type,
            error: true,
            message: "Seat layout request failed",
            available_count: 0,
            booking_process_count: 0,
            available_seats: [],
            booking_process_seats: []
          });
        }
      }

      const totalAvailable = seatTypes.reduce(
        (sum, item) => sum + (item.available_count || 0),
        0
      );

      output.push({
        trip_number: train.trip_number,
        train_name: train.train_name || train.trip_number,
        departure_time: train.departure_date_time,
        arrival_time: train.arrival_date_time,
        seat_types: seatTypes,
        available_count: totalAvailable
      });
    }

    // Return only trains with actual available seats
    const availableTrains = output.filter(
      train => train.available_count > 0
    );

    res.json({
      success: true,
      total: availableTrains.length,
      trains: availableTrains,
      message: "Seat availability check completed"
    });

  } catch (error) {
    console.error("SEARCH ERROR:", error.message);

    res.status(500).json({
      success: false,
      message: "Search failed"
    });
  }
});

// ===============================
// SERVER
// ===============================

const PORT = process.env.PORT || 10000;

app.listen(PORT, "0.0.0.0", () => {
  console.log(
    "Find Available Ticket Backend running on port:",
    PORT
  );
});
