-- +goose Up
ALTER TABLE urls
ALTER COLUMN short_code TYPE VARCHAR(32);

-- +goose Down
ALTER TABLE urls
ALTER COLUMN short_code TYPE VARCHAR(7);
