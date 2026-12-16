# Client02 Backup & Restore Guide

- **Automatic & Manual Backups**: Backups are saved locally to `%APPDATA%\iSysware Trading ERP - Client02\Backups` (and optionally mirrored to an external drive configured under **Utilities -> Data Backup**).
- **Client02 Protection**: Every backup is tagged internally with `client02` identity. Attempting to restore a backup from another installation or an unverified file is safely blocked.
- **Restoring a Backup**: Open **Utilities -> Data Backup**, select a valid Client02 backup (or browse to a `.sqlite` backup file), validate it, and confirm restore. The application will safely replace the active database and preserve integrity.
