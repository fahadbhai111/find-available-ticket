
import requests
from getpass import getpass
from detailsSeatAvailability import main, set_token

API = "https://railspaapi.shohoz.com/v1.0"

print("\n=== Find Available Ticket | Live API Test ===")

phone = input("Railway Mobile Number: ")
password = getpass("Railway Password: ")

# Step 1: Login
print("\n[1/4] Testing Railway Login...")

try:
    response = requests.post(
        f"{API}/app/auth/sign-in",
        json={
            "mobile_number": phone,
            "password": password
        },
        timeout=30
    )

    print("Login HTTP Status:", response.status_code)

    data = response.json()

    if response.status_code != 200:
        print("LOGIN FAILED:", data.get("error", data))
        raise SystemExit

    token = data.get("data", {}).get("token")

    if not token:
        print("Token not found in response.")
        raise SystemExit

    set_token(token)
    print("LOGIN SUCCESS - Token received.")

except Exception as e:
    print("LOGIN ERROR:", str(e))
    raise SystemExit

# Step 2: Station details
origin = input("\nFrom Station (exact name): ")
destination = input("To Station (exact name): ")
journey_date = input("Journey Date (e.g. 30-Dec-2026): ")

config = {
    "from_city": origin,
    "to_city": destination,
    "date_of_journey": journey_date,
    "seat_class": "S_CHAIR"
}

# Step 3: Train Search
print("\n[2/4] Testing Train Search...")

result = main(config)

if "error" in result:
    print("TRAIN SEARCH RESULT:", result["error"])
    if "details" in result:
        print("Seat layout returned 422 for all trains.")
        print(result["details"])
    raise SystemExit

print("[3/4] Train Search SUCCESS")
print("Total trains:", len(result))

# Step 4: Seat availability
print("\n[4/4] Seat Availability Results")

for train, details in result.items():
    print("\nTrain:", train)
    print("Departure:", details["departure_time"])
    print("Arrival:", details["arrival_time"])

    for seat in details["seat_data"]:
        print("Class:", seat["type"])
        print("Available:", seat["available_count"])
        print("Booking Process:", seat["booking_process_count"])

        if seat["is_422"]:
            print("Seat Layout: HTTP 422 -", seat.get("error_info"))

print("\n=== LIVE API TEST FINISHED ===")
