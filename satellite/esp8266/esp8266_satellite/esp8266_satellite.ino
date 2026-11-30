
#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
#include <ESP8266HTTPClient.h>
#include <ArduinoJson.h>
#include <EEPROM.h>

#include "secrets.h"

ESP8266WebServer server(80);

// LED pins
const int ONLINE_LED = D5;
const int CHECKOUT_LED = D6;
const int MAINTENANCE_LED = D7;

// Machine status
bool machineCheckedOut = false;
bool machineMaintenance = false;
bool serverStarted = false;

// Machine assignment and synchronization
String assignedMachineId = "";
bool statusSynced = false;
String syncError = "not_synced";

const unsigned long POLL_INTERVAL_MS = 5000;
unsigned long lastPollMs = 0;

// EEPROM layout: magic, ID length, ID bytes
const int EEPROM_SIZE = 128;
const byte EEPROM_MAGIC = 0xA5;
const int MAX_MACHINE_ID_LENGTH = 64;

// Update all three status LEDs
void updateLEDs() {
  bool online = (WiFi.status() == WL_CONNECTED) && serverStarted;

  digitalWrite(ONLINE_LED, online ? HIGH : LOW);
  digitalWrite(
    CHECKOUT_LED,
    machineCheckedOut && !machineMaintenance ? HIGH : LOW
  );
  digitalWrite(MAINTENANCE_LED, machineMaintenance ? HIGH : LOW);
}

// Remember the assigned machine after power loss
bool saveMachineAssignment() {
  int length = assignedMachineId.length();

  if (length > MAX_MACHINE_ID_LENGTH) {
    return false;
  }

  EEPROM.write(0, EEPROM_MAGIC);
  EEPROM.write(1, length);

  for (int i = 0; i < length; i++) {
    EEPROM.write(i + 2, assignedMachineId[i]);
  }

  return EEPROM.commit();
}

// Restore the machine assignment on startup
void loadMachineAssignment() {
  if (EEPROM.read(0) != EEPROM_MAGIC) {
    assignedMachineId = "";
    return;
  }

  int length = EEPROM.read(1);

  if (length > MAX_MACHINE_ID_LENGTH) {
    assignedMachineId = "";
    return;
  }

  assignedMachineId = "";

  for (int i = 0; i < length; i++) {
    assignedMachineId += char(EEPROM.read(i + 2));
  }
}

// Validate machine ID before saving or requesting it
bool validMachineId(const String& id) {
  if (id.length() > MAX_MACHINE_ID_LENGTH) {
    return false;
  }

  for (unsigned int i = 0; i < id.length(); i++) {
    char c = id[i];

    if (!isalnum((unsigned char)c) && c != '-' && c != '_') {
      return false;
    }
  }

  return true;
}

// Read the assigned machine's Active status
void syncMachineStatus() {
  if (assignedMachineId.length() == 0) {
    statusSynced = false;
    syncError = "no_machine_assigned";
    return;
  }

  if (WiFi.status() != WL_CONNECTED) {
    statusSynced = false;
    syncError = "wifi_disconnected";
    return;
  }

  WiFiClient client;
  HTTPClient http;

  String url = String(MAKERSPACE_SERVER_URL)
             + "/api/machine-status?machineId="
             + assignedMachineId;

  http.setTimeout(2500);

  if (!http.begin(client, url)) {
    statusSynced = false;
    syncError = "request_failed";
    return;
  }

  http.addHeader("X-API-Key", MACHINE_STATUS_API_KEY);

  int responseCode = http.GET();

  if (responseCode != 200) {
    statusSynced = false;
    syncError = "http_" + String(responseCode);
    Serial.println("Machine sync failed: " + syncError);
    http.end();
    return;
  }

  // Read the complete HTTP response body before parsing JSON
  String payload = http.getString();

  JsonDocument doc;
  DeserializationError error =
      deserializeJson(doc, payload);

  if (error ||
      !doc["id"].is<const char*>() ||
      !doc["isActive"].is<bool>() ||
      assignedMachineId != doc["id"].as<String>()) {
    statusSynced = false;
    syncError = "invalid_response";
    http.end();
    return;
  }

  bool isActive = doc["isActive"].as<bool>();

  // Inactive machine = maintenance indication
  machineMaintenance = !isActive;

  // Maintenance takes priority over checkout
  if (machineMaintenance) {
    machineCheckedOut = false;
  }

  statusSynced = true;
  syncError = "";
  updateLEDs();

  Serial.print("Machine: ");
  Serial.println(doc["name"].as<String>());

  Serial.print("Active: ");
  Serial.println(isActive ? "YES" : "NO");

  http.end();
}

void handleStatus() {
  JsonDocument doc;

  doc["status"] = "online";
  doc["device"] = "makerspace-satellite";
  doc["checked_out"] = machineCheckedOut;
  doc["maintenance"] = machineMaintenance;
  doc["machine_id"] = assignedMachineId;
  doc["status_synced"] = statusSynced;
  doc["sync_error"] = syncError;

  String response;
  serializeJson(doc, response);

  server.send(200, "application/json", response);
}

void handleNotFound() {
  server.send(
    404,
    "application/json",
    "{\"error\":\"not_found\"}"
  );
}

void handleCommand() {
  // Authenticate the command
  if (!server.hasHeader("X-API-Key") ||
      server.header("X-API-Key") != COMMAND_API_KEY) {
    server.send(
      401,
      "application/json",
      "{\"success\":false,\"error\":\"unauthorized\"}"
    );
    return;
  }

  if (!server.hasArg("plain")) {
    server.send(
      400,
      "application/json",
      "{\"success\":false,\"error\":\"missing_body\"}"
    );
    return;
  }

  JsonDocument doc;
  DeserializationError error =
      deserializeJson(doc, server.arg("plain"));

  if (error) {
    server.send(
      400,
      "application/json",
      "{\"success\":false,\"error\":\"invalid_json\"}"
    );
    return;
  }

  if (!doc["command"].is<const char*>()) {
    server.send(
      400,
      "application/json",
      "{\"success\":false,\"error\":\"missing_or_invalid_command\"}"
    );
    return;
  }

  const char* command = doc["command"].as<const char*>();

  if (strcmp(command, "PING") == 0) {
    Serial.println("Command received: PING");

    server.send(
      200,
      "application/json",
      "{\"success\":true,\"message\":\"PING received\"}"
    );
    return;
  }

  // Assign a machine without reuploading firmware
  if (strcmp(command, "SET_MACHINE") == 0) {
    if (!doc["machineId"].is<const char*>()) {
      server.send(
        400,
        "application/json",
        "{\"success\":false,\"error\":\"invalid_machine_id\"}"
      );
      return;
    }

    String newMachineId = doc["machineId"].as<String>();

    if (!validMachineId(newMachineId)) {
      server.send(
        400,
        "application/json",
        "{\"success\":false,\"error\":\"invalid_machine_id\"}"
      );
      return;
    }

    String previousMachineId = assignedMachineId;
    assignedMachineId = newMachineId;

    if (!saveMachineAssignment()) {
      assignedMachineId = previousMachineId;

      server.send(
        500,
        "application/json",
        "{\"success\":false,\"error\":\"save_failed\"}"
      );
      return;
    }

    // Clear previous machine's displayed status
    machineCheckedOut = false;
    machineMaintenance = false;
    statusSynced = false;
    syncError = "not_synced";

    updateLEDs();

    // Request the new machine's status on next loop
    lastPollMs = millis() - POLL_INTERVAL_MS;

    Serial.print("Assigned machine ID: ");
    Serial.println(assignedMachineId);

    server.send(
      200,
      "application/json",
      "{\"success\":true,\"message\":\"Machine assignment saved\"}"
    );
    return;
  }

  if (strcmp(command, "SET_CHECKOUT") == 0) {
    if (!doc["enabled"].is<bool>()) {
      server.send(
        400,
        "application/json",
        "{\"success\":false,\"error\":\"invalid_enabled\"}"
      );
      return;
    }

    bool enabled = doc["enabled"].as<bool>();

    if (enabled && machineMaintenance) {
      server.send(
        409,
        "application/json",
        "{\"success\":false,\"error\":\"maintenance_active\"}"
      );
      return;
    }

    machineCheckedOut = enabled;
    updateLEDs();

    Serial.print("Machine checked out: ");
    Serial.println(machineCheckedOut ? "YES" : "NO");

    server.send(
      200,
      "application/json",
      "{\"success\":true,\"message\":\"Checkout status updated\"}"
    );
    return;
  }

  if (strcmp(command, "SET_MAINTENANCE") == 0) {
    if (!doc["enabled"].is<bool>()) {
      server.send(
        400,
        "application/json",
        "{\"success\":false,\"error\":\"invalid_enabled\"}"
      );
      return;
    }

    machineMaintenance = doc["enabled"].as<bool>();

    if (machineMaintenance) {
      machineCheckedOut = false;
    }

    updateLEDs();

    Serial.print("Machine maintenance: ");
    Serial.println(machineMaintenance ? "YES" : "NO");

    server.send(
      200,
      "application/json",
      "{\"success\":true,\"message\":\"Maintenance status updated\"}"
    );
    return;
  }

  server.send(
    400,
    "application/json",
    "{\"success\":false,\"error\":\"unsupported_command\"}"
  );
}

void setup() {
  Serial.begin(115200);
  delay(100);

  pinMode(ONLINE_LED, OUTPUT);
  pinMode(CHECKOUT_LED, OUTPUT);
  pinMode(MAINTENANCE_LED, OUTPUT);

  digitalWrite(ONLINE_LED, LOW);
  digitalWrite(CHECKOUT_LED, LOW);
  digitalWrite(MAINTENANCE_LED, LOW);

  EEPROM.begin(EEPROM_SIZE);
  loadMachineAssignment();

  Serial.println();
  Serial.println("Makerspace Satellite Controller");
  Serial.println("Connecting to Wi-Fi...");

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }

  Serial.println();
  Serial.println("Wi-Fi connected.");

  Serial.print("IP address: ");
  Serial.println(WiFi.localIP());

  Serial.print("Assigned machine: ");
  Serial.println(
    assignedMachineId.length() > 0
      ? assignedMachineId
      : "None"
  );

  server.collectHeaders("X-API-Key");
  server.on("/status", HTTP_GET, handleStatus);
  server.on("/command", HTTP_POST, handleCommand);
  server.onNotFound(handleNotFound);

  server.begin();
  serverStarted = true;

  updateLEDs();
  Serial.println("HTTP server started.");

  // Poll immediately after startup
  lastPollMs = millis() - POLL_INTERVAL_MS;
}

void loop() {
  server.handleClient();

  if (millis() - lastPollMs >= POLL_INTERVAL_MS) {
    lastPollMs = millis();
    syncMachineStatus();
  }

  updateLEDs();
}
