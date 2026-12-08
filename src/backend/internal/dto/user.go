package dto

import (
	"encoding/json"
	"time"

	"github.com/google/uuid"
	"github.com/pp-sem6-team/backend/internal/domain"
)

type UserRequest struct {
	Email     *string                   `json:"email,omitempty" binding:"omitempty,email" example:"user@example.com"`
	Name      *string                   `json:"name,omitempty"`
	BirthDate PatchField[time.Time]     `json:"birth_date,omitempty" example:"2000-01-01T00:00:00Z"`
	Gender    PatchField[domain.Gender] `json:"gender,omitempty"`
}

type UserPasswordRequest struct {
	CurrentPassword string `json:"current_password" binding:"required"`
	NewPassword     string `json:"new_password" binding:"required"`
}

type UserResponse struct {
	ID        uuid.UUID      `json:"id"`
	Email     string         `json:"email"`
	Name      string         `json:"name"`
	BirthDate *time.Time     `json:"birth_date"`
	Gender    *domain.Gender `json:"gender"`
	CreatedAt time.Time      `json:"created_at"`
	UpdatedAt time.Time      `json:"updated_at"`
}

type PatchField[T any] struct {
	Present bool
	Value   *T
}

func (f *PatchField[T]) UnmarshalJSON(data []byte) error {
	f.Present = true
	if string(data) == "null" {
		f.Value = nil
		return nil
	}

	var value T
	if err := json.Unmarshal(data, &value); err != nil {
		return err
	}
	f.Value = &value
	return nil
}
