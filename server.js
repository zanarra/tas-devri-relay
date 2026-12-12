const http = require("http");
const WebSocket = require("ws");

const PORT = process.env.PORT || 8080;
const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("Tas Devri Pazari Relay Sunucusu Calisiyor!");
});

const wss = new WebSocket.Server({ server });
let nextRoomId = 1;
const rooms = new Map(); // roomId -> { id, name, hostName, max, inGame, nextPeerId, peers: Map<peerId, ws> }

function publicRooms() {
  const list = [];
  for (const r of rooms.values()) {
    if (!r.inGame && r.peers.size < r.max) {
      list.push({
        id: r.id,
        name: r.name,
        host: r.hostName,
        count: r.peers.size,
        max: r.max,
        relay: true
      });
    }
  }
  return list;
}

function send(ws, obj) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

function broadcastRooms() {
  const msg = { t: "lobbies", list: publicRooms() };
  for (const client of wss.clients) {
    if (!client._roomId) send(client, msg);
  }
}

wss.on("connection", (ws) => {
  ws._roomId = null;
  ws._peerId = 0;

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.t === "list") {
      send(ws, { t: "lobbies", list: publicRooms() });
    } else if (msg.t === "create") {
      const id = String(nextRoomId++);
      const room = {
        id,
        name: String(msg.name || "Lobi").slice(0, 24),
        hostName: String(msg.host || "Oyuncu").slice(0, 16),
        max: Math.max(2, Math.min(4, Number(msg.max) || 4)),
        inGame: false,
        nextPeerId: 2,
        peers: new Map([[1, ws]])
      };
      rooms.set(id, room);
      ws._roomId = id;
      ws._peerId = 1;
      send(ws, { t: "created", roomId: id, peerId: 1 });
      broadcastRooms();
    } else if (msg.t === "join") {
      const room = rooms.get(String(msg.roomId));
      if (!room || room.inGame || room.peers.size >= room.max) {
        send(ws, { t: "error", msg: "Lobi dolu veya bulunamadı" });
        return;
      }
      const pid = room.nextPeerId++;
      room.peers.set(pid, ws);
      ws._roomId = room.id;
      ws._peerId = pid;
      send(ws, { t: "joined", roomId: room.id, roomName: room.name, peerId: pid });
      const hostWs = room.peers.get(1);
      if (hostWs) {
        send(hostWs, { t: "peer_joined", peerId: pid, name: msg.name, dukkan: msg.dukkan, karakter: msg.karakter });
      }
      broadcastRooms();
    } else if (msg.t === "relay") {
      const room = rooms.get(ws._roomId);
      if (!room) return;
      if (msg.inGame === true) room.inGame = true;
      const to = Number(msg.to || 0);
      const out = { t: "relay", from: ws._peerId, kind: msg.kind, data: msg.data };
      if (to > 0) {
        const target = room.peers.get(to);
        if (target) send(target, out);
      } else {
        for (const [pid, pws] of room.peers.entries()) {
          if (pid !== ws._peerId || msg.self) send(pws, out);
        }
      }
    }
  });

  ws.on("close", () => {
    if (!ws._roomId) return;
    const room = rooms.get(ws._roomId);
    if (!room) return;
    room.peers.delete(ws._peerId);
    if (ws._peerId === 1 || room.peers.size === 0) {
      for (const pws of room.peers.values()) {
        send(pws, { t: "closed" });
        pws._roomId = null;
      }
      rooms.delete(room.id);
    } else {
      for (const pws of room.peers.values()) {
        send(pws, { t: "peer_left", peerId: ws._peerId });
      }
    }
    broadcastRooms();
  });
});

server.listen(PORT, () => {
  console.log("Tas Devri Pazari Relay Sunucusu port " + PORT + " uzerinde hazir!");
});
