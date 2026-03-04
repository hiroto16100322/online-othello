const N = 8;
const EMPTY = 0, BLACK = 1, WHITE = 2;

const params = new URLSearchParams(location.search);
const room = params.get("room") || "lobby";

// ルームIDをクエリでサーバーへ渡す
const socket = io({ query: { room } });

let you = { role: "spectator", roomId: room };
let state = null;
let showHint = false;

const dirs = [
  [-1,-1],[-1,0],[-1,1],
  [ 0,-1],       [ 0,1],
  [ 1,-1],[ 1,0],[ 1,1],
];

const elBoard = document.getElementById("board");
const elMeta = document.getElementById("meta");
const elStatus = document.getElementById("status");

document.getElementById("hint").onclick = () => { showHint = !showHint; render(); };
document.getElementById("reset").onclick = () => socket.emit("reset");
document.getElementById("copy").onclick = async () => {
  const url = new URL(location.href);
  url.searchParams.set("room", room);
  try {
    await navigator.clipboard.writeText(url.toString());
    alert("部屋URLをコピーしました！");
  } catch {
    prompt("コピーできない場合はこれを手動コピー:", url.toString());
  }
};

function inBounds(r,c){ return r>=0 && r<N && c>=0 && c<N; }
function opponent(p){ return p === BLACK ? WHITE : BLACK; }

// ヒント表示用：クライアント側でも合法手を計算（サーバーが最終判定）
function flipsForMove(board, r, c, player) {
  if (!inBounds(r,c) || board[r][c] !== EMPTY) return [];
  const opp = opponent(player);
  const flips = [];

  for (const [dr, dc] of dirs) {
    let rr = r + dr, cc = c + dc;
    const line = [];
    while (inBounds(rr,cc) && board[rr][cc] === opp) {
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
      if (flips.length) moves.push({ r, c });
    }
  }
  return moves;
}

socket.on("you", (data) => {
  you = data;
  render();
});

socket.on("state", (data) => {
  state = data;
  render();
});

function roleText(role){
  if (role === "black") return "あなた：黒（先手）";
  if (role === "white") return "あなた：白（後手）";
  return "あなた：観戦";
}

function turnText(turn){
  return turn === BLACK ? "黒の手番" : "白の手番";
}

function render() {
  if (!state) {
    elMeta.textContent = `${roleText(you.role)} / room=${you.roomId}`;
    elStatus.textContent = "接続中…";
    return;
  }

  const { board, turn, ended, winner, counts, players } = state;

  const roomUrl = new URL(location.href);
  roomUrl.searchParams.set("room", you.roomId);

  elMeta.textContent =
    `${roleText(you.role)} / room=${you.roomId} / 参加状況：黒=${players.black ? "埋" : "空"} 白=${players.white ? "埋" : "空"}`;

  let msg = `黒:${counts.black} 白:${counts.white} / ${turnText(turn)}`;
  if (ended) {
    if (winner === "draw") msg += " / 終了：引き分け";
    if (winner === "black") msg += " / 終了：黒の勝ち";
    if (winner === "white") msg += " / 終了：白の勝ち";
  }
  elStatus.textContent = msg;

  // あなたが打てるか
  const yourPlayer =
    you.role === "black" ? BLACK : you.role === "white" ? WHITE : null;
  const canPlay = !ended && yourPlayer && yourPlayer === turn;

  // ヒント
  const hints = new Set();
  if (showHint && !ended && yourPlayer) {
    for (const m of legalMoves(board, turn)) {
      hints.add(`${m.r},${m.c}`);
    }
  }

  elBoard.innerHTML = "";
  for (let r=0; r<N; r++){
    for (let c=0; c<N; c++){
      const cell = document.createElement("div");
      cell.className = "cell";

      if (hints.has(`${r},${c}`)) cell.classList.add("hint");
      if (!canPlay) cell.classList.add("disabled");

      cell.onclick = () => {
        if (!canPlay) return;
        socket.emit("move", { r, c });
      };

      const v = board[r][c];
      if (v !== EMPTY) {
        const disk = document.createElement("div");
        disk.className = "disk " + (v===BLACK ? "black" : "white");
        cell.appendChild(disk);
      }
      elBoard.appendChild(cell);
    }
  }
}