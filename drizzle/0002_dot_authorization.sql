CREATE TABLE `dot_authorization` (
	`credential` text PRIMARY KEY NOT NULL,
	`stage` text NOT NULL,
	`challenge` text NOT NULL,
	`resource` text NOT NULL,
	`refresh` text,
	`expires` integer NOT NULL,
	`refresh_expires` integer NOT NULL
);
