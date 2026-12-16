# Project Rules — erp-backend

- Money is `NUMERIC(14,2)`, quantity is `NUMERIC(18,6)`, never float.
- Every posting (sale, purchase, payment) runs inside one `prisma.$transaction`.
- Journal entries must balance (`debit = credit`); never delete, only reverse.
- Controllers handle request/response only; business logic lives in services.
- Every route needs Joi validation and a privilege check.
- Every module has tests.
- Server listens on `127.0.0.1` only.
