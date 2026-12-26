
const express = require("express");
const cors = require("cors");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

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
    message: "Backend Connected",
    railwayApi: "Not connected yet"
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log("Backend running on port " + PORT);
});
