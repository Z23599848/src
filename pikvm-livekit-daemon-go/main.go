package main

import (
	"bytes"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"time"

	lksdk "github.com/livekit/server-sdk-go/v2"
	livekitpb "github.com/livekit/protocol/livekit"
	"github.com/pion/webrtc/v3"
)

var (
	livekitURL    = getEnv("LIVEKIT_URL", "ws://127.0.0.1:7880")
	livekitKey    = getEnv("LIVEKIT_API_KEY", "devkey")
	livekitSecret = getEnv("LIVEKIT_API_SECRET", "secret")
	piKvmURL      = getEnv("PIKVM_URL", "http://127.0.0.1")
	piKvmUser     = getEnv("PIKVM_USERNAME", "admin")
	piKvmPass     = getEnv("PIKVM_PASSWORD", "admin")
)

func getEnv(key, defaultVal string) string {
	if value, exists := os.LookupEnv(key); exists {
		return value
	}
	return defaultVal
}

func main() {
	log.Println("Starting PiKVM-to-LiveKit Go Bridge...")

	roomCB := &lksdk.RoomCallback{
		ParticipantCallback: lksdk.ParticipantCallback{
			OnDataReceived: func(data []byte, params lksdk.DataReceiveParams) {
				// We received a JSON blob from the data channel representing HID events
				// Proxied directly to localhost PiKVM
				go sendToPiKVM(data)
			},
		},
	}

	room, err := lksdk.ConnectToRoom(livekitURL, lksdk.ConnectInfo{
		APIKey:              livekitKey,
		APISecret:           livekitSecret,
		RoomName:            "pikvm-control",
		ParticipantIdentity: "pikvm-bridge",
		ParticipantName:     "Raspberry Pi Controller",
	}, roomCB)
	if err != nil {
		log.Fatalf("could not connect to LiveKit: %v", err)
	}

	log.Println("Connected to LiveKit Room!")

	// Setting up a dummy video track to represent the connection
	// In production, you would read from the uStreamer /run/kvmd/ustreamer-h264.sock
	// parse NAL units, and write them to this track!
	track, err := webrtc.NewTrackLocalStaticSample(webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeH264}, "pikvm-screen", "camera")
	if err != nil {
		log.Fatalf("could not create video track: %v", err)
	}

	_, err = room.LocalParticipant.PublishTrack(track, &lksdk.TrackPublicationOptions{
		Name:   "pikvm-screen",
		Source: livekitpb.TrackSource_SCREEN_SHARE,
	})
	if err != nil {
		log.Fatalf("could not publish video track: %v", err)
	}

	log.Println("Ready to receive HID events.")
	
	// Keep process alive
	select {}
}

func sendToPiKVM(payload []byte) {
	req, err := http.NewRequest("POST", fmt.Sprintf("%s/api/hid/events", piKvmURL), bytes.NewBuffer(payload))
	if err != nil {
		log.Printf("Error building HID request: %v", err)
		return
	}
	req.SetBasicAuth(piKvmUser, piKvmPass)
	req.Header.Set("Content-Type", "application/json")

	client := &http.Client{Timeout: 2 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		log.Printf("Failed to send HID to PiKVM: %v", err)
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		log.Printf("PiKVM HID error [%d]: %s", resp.StatusCode, string(body))
	}
}
