package jwt

import (
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

func TestRefreshTokensHaveUniqueIDs(t *testing.T) {
	secret := []byte("test-secret")
	manager := NewManager(string(secret), time.Minute, time.Hour)
	userID := uuid.New()
	tokenIDs := make(map[string]bool)

	for range 2 {
		rawToken, _, err := manager.GenerateRefreshToken(userID)
		if err != nil {
			t.Fatal(err)
		}
		claims := &Claims{}
		if _, err := jwt.ParseWithClaims(rawToken, claims, func(_ *jwt.Token) (any, error) {
			return secret, nil
		}); err != nil {
			t.Fatal(err)
		}
		if _, err := uuid.Parse(claims.ID); err != nil {
			t.Fatalf("refresh token ID must be a UUID: %v", err)
		}
		if tokenIDs[claims.ID] {
			t.Fatal("refresh tokens for the same user share a token ID")
		}
		tokenIDs[claims.ID] = true

		parsedUserID, tokenType, err := manager.ParseToken(rawToken)
		if err != nil || parsedUserID != userID || tokenType != TokenTypeRefresh {
			t.Fatalf("refresh token returned unexpected identity: %v, %s, %v", parsedUserID, tokenType, err)
		}
	}
}
