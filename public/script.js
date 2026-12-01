const socket = io();

// Состояние приложения
let currentScreen = 'lobby';
let currentRoom = null;
let playerName = localStorage.getItem('playerName') || '';
let currentPlayerId = null;
let gameState = null;
let selectedPositions = [];
let myTurn = false;
let timerInterval = null;
let timeLeft = 45;


// Элементы DOM
const lobbyScreen = document.getElementById('lobby-screen');
const roomScreen = document.getElementById('room-screen');
const gameScreen = document.getElementById('game-screen');
const playerNameInput = document.getElementById('player-name');
const createRoomBtn = document.getElementById('create-room-btn');
const joinRoomBtn = document.getElementById('join-room-btn');
const roomCodeInput = document.getElementById('room-code-input');
const errorMessage = document.getElementById('error-message');
const roomCodeDisplay = document.getElementById('room-code-display');
const playersList = document.getElementById('players-list');
const readyBtn = document.getElementById('ready-btn');
const leaveRoomBtn = document.getElementById('leave-room-btn');
const leaveGameBtn = document.getElementById('leave-game-btn');
const gameRoomCode = document.getElementById('game-room-code');
const turnIndicator = document.getElementById('turn-indicator');
const gameBoard = document.getElementById('game-board');
const wordInput = document.getElementById('word-input');
const selectedLettersDiv = document.getElementById('selected-letters');
const submitWordBtn = document.getElementById('submit-word-btn');
const gameOverModal = document.getElementById('game-over-modal');
const winnerInfo = document.getElementById('winner-info');
const finalScores = document.getElementById('final-scores');
const restartGameBtn = document.getElementById('restart-game-btn');
const backToLobbyBtn = document.getElementById('back-to-lobby-btn');

// Инициализация
if (playerName) {
    playerNameInput.value = playerName;
}

// Обработчики событий интерфейса
playerNameInput.addEventListener('input', (e) => {
    playerName = e.target.value.trim();
    localStorage.setItem('playerName', playerName);
});

createRoomBtn.addEventListener('click', () => {
    if (!playerName) {
        showError('Введите ваше имя');
        return;
    }
    socket.emit('create-room', playerName);
});

joinRoomBtn.addEventListener('click', () => {
    const code = roomCodeInput.value.trim();
    if (!playerName) {
        showError('Введите ваше имя');
        return;
    }
    if (!code || code.length !== 4) {
        showError('Введите 4-значный код комнаты');
        return;
    }
    socket.emit('join-room', { roomCode: code, playerName });
});

readyBtn.addEventListener('click', () => {
    if (currentRoom) {
        socket.emit('player-ready', { roomCode: currentRoom });
    }
});

leaveRoomBtn.addEventListener('click', () => {
    if (currentRoom) {
        socket.emit('leave-room', { roomCode: currentRoom });
    }
});

leaveGameBtn.addEventListener('click', () => {
    if (currentRoom) {
        socket.emit('leave-room', { roomCode: currentRoom });
        showScreen('lobby');
    }
});

restartGameBtn.addEventListener('click', () => {
    if (currentRoom) {
        socket.emit('restart-game', { roomCode: currentRoom });
        gameOverModal.classList.remove('active');
    }
});

backToLobbyBtn.addEventListener('click', () => {
    if (currentRoom) {
        socket.emit('leave-room', { roomCode: currentRoom });
    }
    gameOverModal.classList.remove('active');
    showScreen('lobby');
});

submitWordBtn.addEventListener('click', () => {
    if (!myTurn || !gameState || selectedPositions.length < 2) return;
    
    const word = wordInput.value.replace(/\s+/g, '');
    socket.emit('submit-word', {
        roomCode: currentRoom,
        word: word,
        selectedLetters: selectedPositions
    });
});

// Обработчики сокетов
socket.on('room-created', (data) => {
    currentRoom = data.roomCode;
    currentPlayerId = socket.id;
    updatePlayersList(data.players);
    roomCodeDisplay.textContent = data.roomCode;
    showScreen('room');
});

socket.on('room-joined', (data) => {
    currentRoom = data.roomCode;
    currentPlayerId = socket.id;
    updatePlayersList(data.players);
    roomCodeDisplay.textContent = data.roomCode;
    showScreen('room');
});

socket.on('player-joined', (data) => {
    updatePlayersList(data.players);
});

socket.on('player-updated', (data) => {
    updatePlayersList(data.players);
});

socket.on('room-state', (data) => {
    if (data.gameState) {
        gameState = data.gameState;
        updateGameScreen();
    }
    updatePlayersList(data.players);
});

socket.on('game-started', (data) => {
    gameState = data.gameState;
    currentPlayerId = socket.id;
    gameRoomCode.textContent = currentRoom;
    selectedPositions = [];
    updateGameScreen();
    showScreen('game');
});

socket.on('game-updated', (data) => {
    gameState = data.gameState;
    updateGameScreen();
    
    // Если это был мой ход, очищаем выбранные буквы
    if (data.lastMove && data.lastMove.player === socket.id) {
        selectedPositions = [];
        updateWordInput();
    }
});

socket.on('turn-changed', (data) => {
    gameState.players = data.players;
    myTurn = (data.currentTurn === socket.id);
    updateTurnIndicator();
    updatePlayersCards();
    
    if (myTurn) {
        // Можно добавить звуковой сигнал или вибрацию
        wordInput.placeholder = 'Ваш ход! Выберите буквы';
    } else {
        wordInput.placeholder = 'Сейчас ход другого игрока';
    }
});

socket.on('letter-selected', (data) => {
    // Добавляем букву в выбранные
    selectedPositions.push({
        row: data.position.row,
        col: data.position.col,
        letter: data.letter
    });
    updateWordInput();
    updateBoardSelection();
});

socket.on('letter-deselected', (data) => {
    // Убираем букву из выбранных
    selectedPositions = selectedPositions.filter(
        pos => !(pos.row === data.position.row && pos.col === data.position.col)
    );
    updateWordInput();
    updateBoardSelection();
});

socket.on('game-finished', (data) => {
    gameState = data.gameState;
    showGameOver(data.winner);
});

socket.on('game-restarted', (data) => {
    updatePlayersList(data.players);
    showScreen('room');
});

socket.on('player-left', (data) => {
    if (currentScreen === 'game' && data.gameState) {
        gameState = data.gameState;
        updateGameScreen();
    }
    if (data.players) {
        updatePlayersList(data.players);
    }
});

socket.on('left-room', () => {
    currentRoom = null;
    gameState = null;
    selectedPositions = [];
    showScreen('lobby');
});

socket.on('error', (message) => {
    showError(message);
});

// Функции обновления интерфейса
function showScreen(screenName) {
    currentScreen = screenName;
    lobbyScreen.classList.remove('active');
    roomScreen.classList.remove('active');
    gameScreen.classList.remove('active');
    
    if (screenName === 'lobby') {
        lobbyScreen.classList.add('active');
    } else if (screenName === 'room') {
        roomScreen.classList.add('active');
    } else if (screenName === 'game') {
        gameScreen.classList.add('active');
    }
}

function showError(message) {
    errorMessage.textContent = message;
    setTimeout(() => {
        errorMessage.textContent = '';
    }, 3000);
}

function updatePlayersList(players) {
    playersList.innerHTML = '';
    
    players.forEach(player => {
        const playerEl = document.createElement('div');
        playerEl.className = `player-item ${player.ready ? 'ready' : ''}`;
        playerEl.innerHTML = `
            <span class="player-name">${player.name}</span>
            <span class="player-status">${player.ready ? 'Готов' : 'Не готов'}</span>
        `;
        
        // Добавляем цветовую индикацию
        if (player.color) {
            playerEl.style.borderLeftColor = player.color.primary;
            playerEl.style.borderLeftWidth = '5px';
        }
        
        playersList.appendChild(playerEl);
    });
    
    // Обновляем кнопку готовности
    const currentPlayer = players.find(p => p.socketId === socket.id);
    if (currentPlayer) {
        readyBtn.textContent = currentPlayer.ready ? 'Не готов' : 'Готов';
    }
}

function updateGameScreen() {
    if (!gameState) return;
    
    updatePlayersCards();
    updateBoard();
    updateTurnIndicator();
    updateSubmitButton();
}

function startTimer() {
    stopTimer();
    timeLeft = 45;
    updateTimerDisplay();
    
    timerInterval = setInterval(() => {
        if (timeLeft > 0 && myTurn) {
            timeLeft--;
            updateTimerDisplay();
            
            if (timeLeft <= 10) {
                document.getElementById('timer').classList.add('warning');
            }
            
            if (timeLeft === 0) {
                stopTimer();
            }
        }
    }, 1000);
}

function stopTimer() {
    if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
    }
    document.getElementById('timer').classList.remove('warning');
}

function updateTimerDisplay() {
    const timerEl = document.getElementById('timer');
    timerEl.textContent = `${timeLeft}s`;
}

function updatePlayersCards() {
    const players = gameState.players;
    
    // Скрываем все карточки по умолчанию
    document.getElementById('player1-card').style.display = 'none';
    document.getElementById('player2-card').style.display = 'none';
    document.getElementById('player3-card').style.display = 'none';
    document.getElementById('player4-card').style.display = 'none';
    
    // Показываем и заполняем карточки игроков
    players.forEach((player, index) => {
        const cardId = `player${index + 1}-card`;
        const card = document.getElementById(cardId);
        if (card) {
            card.style.display = 'block';
            
            // Устанавливаем имя и очки
            document.getElementById(`player${index + 1}-name`).textContent = player.name;
            document.getElementById(`player${index + 1}-score`).textContent = player.score;
            
            // Устанавливаем цвет
            if (player.color) {
                card.style.borderColor = player.color.primary;
            }
            
            // Обновляем историю
            const historyEl = document.getElementById(`player${index + 1}-history`);
            historyEl.innerHTML = '';
            
            if (player.history && player.history.length > 0) {
                // Показываем последние 5 ходов
                const recentHistory = player.history.slice(-5);
                recentHistory.forEach(item => {
                    const historyItem = document.createElement('div');
                    historyItem.className = 'history-item';
                    
                    if (item.displayText) {
                        // Используем HTML с цветами
                        historyItem.innerHTML = `<strong>${item.word}</strong>${item.displayText.replace(item.word, '')}`;                    } else {
                        // Старый формат для обратной совместимости
                        historyItem.innerHTML = `
                            <span>${item.word}</span>
                            <span>+${item.points}</span>
                        `;
                    }
                    
                    historyEl.appendChild(historyItem);
                });
            }
            
            // Подсвечиваем текущего игрока
            if (player.socketId === gameState.currentTurn) {
                card.classList.add('current-turn');
            } else {
                card.classList.remove('current-turn');
            }
        }
    });
}

function updateBoard() {
    if (!gameState || !gameState.board) return;
    
    const board = gameState.board;
    const size = board.length;
    
    gameBoard.style.gridTemplateColumns = `repeat(${size}, 1fr)`;
    gameBoard.innerHTML = '';
    
    for (let i = 0; i < size; i++) {
        for (let j = 0; j < size; j++) {
            const cell = board[i][j];
            const cellDiv = document.createElement('div');
            cellDiv.className = 'board-cell';
            cellDiv.textContent = cell.letter;
            
            // Устанавливаем цвет владельца
            if (cell.owner) {
                const owner = gameState.players.find(p => p.socketId === cell.owner);
                if (owner && owner.color) {
                    cellDiv.style.backgroundColor = owner.color.secondary;
                    cellDiv.style.borderColor = owner.color.primary;
                }
            }
            
            // Проверяем, выбрана ли буква
            const isSelected = selectedPositions.some(
                pos => pos.row === i && pos.col === j
            );
            if (isSelected) {
                cellDiv.classList.add('selected');
            }
            
            // Добавляем обработчик клика (убрали проверку на владельца)
            cellDiv.addEventListener('click', () => handleCellClick(i, j, cell));
            
            gameBoard.appendChild(cellDiv);
        }
    }
}

function handleCellClick(row, col, cell) {
    if (!myTurn) return;
    
    // Проверяем, не выбрана ли уже эта буква
    const existingIndex = selectedPositions.findIndex(
        pos => pos.row === row && pos.col === col
    );
    
    if (existingIndex !== -1) {
        // Убираем букву из выбранных
        socket.emit('deselect-letter', {
            roomCode: currentRoom,
            position: { row, col }
        });
    } else {
        // Проверяем лимит на количество букв
        if (selectedPositions.length >= 10) {
            showError('Максимум 10 букв в слове');
            return;
        }
        
        // Выбираем букву (даже если занята другим игроком)
        socket.emit('select-letter', {
            roomCode: currentRoom,
            position: { row, col }
        });
    }
}

function updateWordInput() {
    const word = selectedPositions.map(pos => pos.letter).join('');
    wordInput.value = word;
    
    // Обновляем отображение выбранных букв
    selectedLettersDiv.innerHTML = '';
    selectedPositions.forEach((pos, index) => {
        const letterEl = document.createElement('div');
        letterEl.className = 'selected-letter';
        letterEl.textContent = pos.letter;
        letterEl.addEventListener('click', () => {
            socket.emit('deselect-letter', {
                roomCode: currentRoom,
                position: { row: pos.row, col: pos.col }
            });
        });
        selectedLettersDiv.appendChild(letterEl);
    });
    
    updateSubmitButton();
}

function updateBoardSelection() {
    const cells = document.querySelectorAll('.board-cell');
    cells.forEach((cell, index) => {
        const row = Math.floor(index / gameState.board.length);
        const col = index % gameState.board.length;
        
        const isSelected = selectedPositions.some(
            pos => pos.row === row && pos.col === col
        );
        
        if (isSelected) {
            cell.classList.add('selected');
        } else {
            cell.classList.remove('selected');
        }
    });
}

function updateTurnIndicator() {
    if (!gameState) return;
    
    const currentPlayer = gameState.players.find(p => p.socketId === gameState.currentTurn);
    
    if (currentPlayer) {
        if (myTurn) {
            turnIndicator.textContent = 'ВАШ ХОД!';
            turnIndicator.className = 'turn-indicator your-turn';
            submitWordBtn.disabled = false;
            startTimer(); // Запускаем таймер
        } else {
            turnIndicator.textContent = `Ход: ${currentPlayer.name}`;
            turnIndicator.className = 'turn-indicator';
            submitWordBtn.disabled = true;
            stopTimer(); // Останавливаем таймер
        }
    }
}

function updateSubmitButton() {
    submitWordBtn.disabled = !myTurn || selectedPositions.length < 2;
}

function showGameOver(winner) {
    if (!gameState) return;
    
    winnerInfo.textContent = winner ? `Победитель: ${winner.name}!` : 'Игра завершена!';
    
    finalScores.innerHTML = '<h3>Итоговые очки:</h3>';
    gameState.players.sort((a, b) => b.score - a.score).forEach(player => {
        const scoreItem = document.createElement('div');
        scoreItem.className = 'final-score-item';
        scoreItem.innerHTML = `
            <span>${player.name}</span>
            <span>${player.score}</span>
        `;
        finalScores.appendChild(scoreItem);
    });
    
    gameOverModal.classList.add('active');
}

// Обработка перезагрузки страницы
window.addEventListener('beforeunload', () => {
    if (currentRoom) {
        socket.emit('leave-room', { roomCode: currentRoom });
    }
});

// Автоматическое подключение к комнате при перезагрузке
socket.on('connect', () => {
    const urlParams = new URLSearchParams(window.location.search);
    const roomCode = urlParams.get('room');
    
    if (roomCode) {
        roomCodeInput.value = roomCode;
        if (playerName) {
            socket.emit('join-room', { roomCode, playerName });
        }
    }
});