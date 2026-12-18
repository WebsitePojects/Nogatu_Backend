-- V053: Member login log (tracker MLM #7, Sir Dino 2026-12-03).
-- One row per successful member portal login. Needed before login can count toward dormancy:
-- the dormant rule leaves login out until six months of these rows exist.
-- Append-only: rows are never updated or deleted by the app. No money column.
-- Admin "view as" does not log in as the member and writes no row here.
CREATE TABLE IF NOT EXISTS member_login_logtab (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  uid INT NOT NULL,
  logged_in_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  ip_address VARCHAR(45) NULL,
  user_agent VARCHAR(255) NULL,
  PRIMARY KEY (id),
  KEY idx_mll_uid_time (uid, logged_in_at),
  KEY idx_mll_time (logged_in_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
