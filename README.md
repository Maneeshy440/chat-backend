# Chat Backend – Node.js + TypeScript + MySQL + Firebase Firestore

1:1 and group chat backend. **Users, chats and membership** live in MySQL; **messages, read receipts and last-seen markers** live in Firestore.

## Stack
Node.js · TypeScript (`strict`, `noUncheckedIndexedAccess`) · Express · `mysql2` · `firebase-admin` · `zod` (request validation)

## Architecture

```
Client ──HTTP──> Express routes (zod validation)
                   └─ services
                        ├─ chatService    -> MySQL  (users, chats, chat_members)
                        └─ messageService -> Firestore   (messages, readBy, lastSeen)
```

Every message operation first checks **membership in MySQL** (source of truth for who is in a chat), then reads/writes Firestore.

### MySQL 8 (`schema.sql`, InnoDB, utf8mb4)
| Table | Purpose |
|---|---|
| `users` | `id CHAR(36)` (UUID generated in the app), `name` |
| `chats` | `id`, `type` (`direct`/`group`), `name`, `direct_key` (UNIQUE) |
| `chat_members` | `(chat_id, user_id)` PK, `role` (`admin`/`member`) |

`direct_key = "<smallerUserId>:<largerUserId>"` with a UNIQUE constraint means a pair of users can only ever have **one** 1:1 chat, even with concurrent `POST /chat/create` calls (the insert is attempted first; on `ER_DUP_ENTRY` the existing chat is returned).

### Firestore
```
chats/{chatId}/messages/{messageId}  { senderId, text, createdAt, editedAt, deleted, readBy: { <userId>: Timestamp } }
chats/{chatId}/lastSeen/{userId}     { messageId, messageCreatedAt, updatedAt }
```
Design decisions
- **Ordering**: `createdAt` uses `FieldValue.serverTimestamp()` (no client clock skew); ties broken by document id.
- **Read receipts**: `readBy` map on the message, updated in a transaction → idempotent (first read time is kept).
- **Last seen**: one doc per user per chat; only moves **forward** so out-of-order requests can't rewind it.
- **Pagination**: `limit` (1–100, default 50) + optional `before=<messageId>` cursor; response returns `nextCursor`.
- **Deletes are soft** (content wiped, doc kept) so cursors/ordering/receipts stay consistent.
- `firestore.rules` denies all client access; only this backend (Admin SDK) touches Firestore.

## Setup

```bash
npm install
cp .env.example .env

# 1) MySQL 8
docker compose up -d         # wait ~20s for MySQL to initialise
npm run migrate

# 2) Firestore – local emulator (no Firebase account needed)
npx firebase-tools emulators:start --only firestore      # port 8080 (needs Java)
#    ...or use a real project: set FIREBASE_SERVICE_ACCOUNT_PATH in .env and remove FIRESTORE_EMULATOR_HOST

# 3) Run
npm run dev            # http://localhost:3000
# production: npm run build && npm start
```

## API

| # | Method & path | Body / query | Response |
|---|---|---|---|
| 1 | `POST /chat/create` | `{ userAId, userBId }` | `{ chatId }` (201 new / 200 existing) |
| 2 | `POST /chat/:chatId/message/send` | `{ senderId, text }` | message (201) |
| 3 | `GET /chat/:chatId/messages?limit=50` | optional `before`, `userId` | `{ messages[], nextCursor }` oldest→newest |
| 4 | `POST /chat/:chatId/message/:messageId/read` | `{ userId }` | `{ messageId, userId, alreadyRead, readAt }` |
| 5 | `POST /chat/:chatId/lastseen` | `{ userId, messageId }` | `{ userId, messageId, updatedAt }` |
| 6 | `GET /user/:userId/chats` | – | `{ chats: [{ id, type, name, memberIds[], createdAt }] }` |
| – | `POST /users` · `GET /users/:id` | `{ name }` | helper endpoints for testing |
| – | `GET /chat/:chatId/lastseen` | – | last-seen per user |

**Bonus**
| Method & path | Body / query |
|---|---|
| `POST /chat/group` | `{ name, creatorId, memberIds[] }` (creator = admin) |
| `POST /chat/:chatId/members` | `{ requesterId, userId }` (admin only) |
| `DELETE /chat/:chatId/members/:userId?requesterId=` | admin removes anyone; a member can remove themself |
| `PATCH /chat/:chatId/message/:messageId` | `{ userId, text }` (author only) |
| `DELETE /chat/:chatId/message/:messageId?userId=` | author only, soft delete |

Errors: `400` validation · `403` not a member / not allowed · `404` not found · `409` conflict · body `{ "error": "..." }`.

## Quick test (curl)

```bash
A=$(curl -s -XPOST localhost:3000/users -H 'content-type: application/json' -d '{"name":"Alice"}' | jq -r .id)
B=$(curl -s -XPOST localhost:3000/users -H 'content-type: application/json' -d '{"name":"Bob"}'   | jq -r .id)

CHAT=$(curl -s -XPOST localhost:3000/chat/create -H 'content-type: application/json' \
  -d "{\"userAId\":\"$A\",\"userBId\":\"$B\"}" | jq -r .chatId)

MSG=$(curl -s -XPOST localhost:3000/chat/$CHAT/message/send -H 'content-type: application/json' \
  -d "{\"senderId\":\"$A\",\"text\":\"Hello Bob\"}" | jq -r .id)

curl -s "localhost:3000/chat/$CHAT/messages?limit=50"
curl -s -XPOST localhost:3000/chat/$CHAT/message/$MSG/read -H 'content-type: application/json' -d "{\"userId\":\"$B\"}"
curl -s -XPOST localhost:3000/chat/$CHAT/lastseen -H 'content-type: application/json' -d "{\"userId\":\"$B\",\"messageId\":\"$MSG\"}"
curl -s localhost:3000/user/$A/chats
```

## Notes / assumptions
- No authentication was specified, so user ids are passed in the request. In production, derive the user id from a verified token (e.g. Firebase Auth ID token) instead of trusting the body.
- Clients needing real-time updates can subscribe to `chats/{chatId}/messages` via Firestore listeners (add security rules + custom claims first).
