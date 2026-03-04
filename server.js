const path = require("path");
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  // Render等のプロキシ配下でも動きやすい設定（基本はこれでOK）
  cors: { origin: true, credentials: true },
});

app.use(express.static("public"));

// 念のため / で index.html を返す（Cannot GET / 対策）
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});
const N = 8;
const EMPTY = 0, BLACK = 1, WHITE = 2;

const dirs = [
  [-1,-1],[-1,0],[-1,1],
  [ 0,-1],       [ 0,1],
  [ 1,-1],[ 1,0],[ 1,1],
];

function inBounds(r,c){ return r>=0 && r<N && c>=0 && c<N; }
function opp(p){ return p === BLACK ? WHITE : BLACK; }

function newBoard() {
  const b = Array.from({ length: N }, () => Array(N).fill(EMPTY));
  b[3][3] = WHITE; b[3][4] = BLACK;
  b[4][3] = BLACK; b[4][4] = WHITE;
  return b;
}

function flipsForMove(board, r, c, player) {
  if (!inBounds(r,c) || board[r][c] !== EMPTY) return [];
  const o = opp(player);
  const flips = [];

  for (const [dr, dc] of dirs) {
    let rr = r + dr, cc = c + dc;
    const line = [];
    while (inBounds(rr,cc) && board[rr][cc] === o) {
      line.push([rr,cc]);
      rr += dr; cc += dc;
    }
    if (line.length > 0 && inBounds(rr,cc) && board[rr][cc] === player) {
      flips.push(...line);
    }
  }
  return flips;
}

function legalMoves(board, player) {
  const moves = [];
  for (let r=0; r<N; r++){
    for (let c=0; c<N; c++){
      const flips = flipsForMove(board, r, c, player);
      if (flips.length) moves.push({ r, c, flips });
    }
  }
  return moves;
}

function count(board) {
  let b=0,w=0;
  for (let r=0;r<N;r++) for (let c=0;c<N;c++){
    if (board[r][c]===BLACK) b++;
    if (board[r][c]===WHITE) w++;
  }
  return { black: b, white: w };
}

function gameOver(board) {
  return legalMoves(board, BLACK).length === 0 && legalMoves(board, WHITE).length === 0;
}

function winnerText(board) {
  const { black, white } = count(board);
  if (black === white) return "draw";
  return black > white ? "black" : "white";
}

// roomId -> state
const rooms = new Map();

function getRoom(roomId) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, {
      board: newBoard(),
      turn: BLACK,
      players: { black: null, white: null },
      lastMove: null,
      ended: false,
      winner: null,
    });
  }
  return rooms.get(roomId);
}

function roleOf(room, socketId) {
  if (room.players.black === socketId) return "black";
  if (room.players.white === socketId) return "white";
  return "spectator";
}

function emitState(roomId) {
  const room = getRoom(roomId);
  const payload = {
    roomId,
    board: room.board,
    turn: room.turn,
    ended: room.ended,
    winner: room.winner,
    counts: count(room.board),
    lastMove: room.lastMove,
    players: {
      black: !!room.players.black,
      white: !!room.players.white,
    },
  };
  io.to(roomId).emit("state", payload);
}

function tryResetIfEmpty(roomId) {
  const room = getRoom(roomId);
  const hasAnyone = room.players.black || room.players.white;
  const socketsInRoom = io.sockets.adapter.rooms.get(roomId);
  const numConnected = socketsInRoom ? socketsInRoom.size : 0;

  // 完全に誰もいなくなったら状態初期化（メモリ節約＆次の人がすぐ遊べる）
  if (!hasAnyone && numConnected === 0) {
    rooms.delete(roomId);
  }
}

io.on("connection", (socket) => {
  const roomId = String(socket.handshake.query.room || "lobby").slice(0, 32);
  const room = getRoom(roomId);

  socket.join(roomId);

  // 役割割当（先着2名が黒→白）
  if (!room.players.black) room.players.black = socket.id;
  else if (!room.players.white) room.players.white = socket.id;

  socket.emit("you", { role: roleOf(room, socket.id), roomId });
  emitState(roomId);

  socket.on("move", ({ r, c }) => {
    const room = getRoom(roomId);
    if (room.ended) return;

    const role = roleOf(room, socket.id);
    const player = role === "black" ? BLACK : role === "white" ? WHITE : null;
    if (!player) return;              // 観戦者は打てない
    if (player !== room.turn) return; // 手番でない

    if (!Number.isInteger(r) || !Number.isInteger(c)) return;
    if (!inBounds(r,c)) return;

    const flips = flipsForMove(room.board, r, c, player);
    if (!flips.length) return; // 非合法手

    // 着手
    room.board[r][c] = player;
    for (const [rr,cc] of flips) room.board[rr][cc] = player;
    room.lastMove = { r, c, player };

    // 次の手番（パス処理）
    const next = opp(room.turn);
    if (legalMoves(room.board, next).length > 0) {
      room.turn = next;
    } else if (legalMoves(room.board, room.turn).length > 0) {
      // 相手が打てない => パスで同じ手番継続
      room.turn = room.turn;
    } else {
      // 両者打てない => 終了
      room.ended = true;
      room.winner = winnerText(room.board);
    }

    // 念のため終了判定
    if (!room.ended && gameOver(room.board)) {
      room.ended = true;
      room.winner = winnerText(room.board);
    }

    emitState(roomId);
  });

  socket.on("reset", () => {
    const room = getRoom(roomId);
    const role = roleOf(room, socket.id);
    if (role === "spectator") return; // 観戦者はリセット不可（好みで変えてOK）

    room.board = newBoard();
    room.turn = BLACK;
    room.lastMove = null;
    room.ended = false;
    room.winner = null;
    emitState(roomId);
  });

  socket.on("disconnect", () => {
    const room = getRoom(roomId);
    if (room.players.black === socket.id) room.players.black = null;
    if (room.players.white === socket.id) room.players.white = null;

    // すでに接続中の人がいれば、空き枠に観戦者から繰り上げ
    const socketsInRoom = io.sockets.adapter.rooms.get(roomId);
    if (socketsInRoom) {
      for (const sid of socketsInRoom) {
        if (!room.players.black) room.players.black = sid;
        else if (!room.players.white) room.players.white = sid;
        else break;
      }
      // 各自の役割を更新通知
      for (const sid of socketsInRoom) {
        const s = io.sockets.sockets.get(sid);
        if (s) s.emit("you", { role: roleOf(room, sid), roomId });
      }
    }

    emitState(roomId);
    tryResetIfEmpty(roomId);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Server listening on ${PORT}`);
});