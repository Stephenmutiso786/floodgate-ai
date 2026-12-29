from app.tasks import refresh_monitored_locations

if __name__ == "__main__":
    result = refresh_monitored_locations.delay()
    print(f"Weather refresh queued as task {result.id}.")
