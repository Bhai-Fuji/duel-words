const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

// Поиск айпи компа
function getLocalIp() {
    const { networkInterfaces } = require('os');
    const nets = networkInterfaces();
    
    for (const name of Object.keys(nets)) {
        for (const net of nets[name]) {
            if (net.family === 'IPv4' && !net.internal) {
                console.log(`Найден адаптер: ${name} - ${net.address}`);
                
                if (net.address.startsWith('192.168.0.') || 
                    net.address.startsWith('192.168.1.')) {
                    return net.address;
                }
            }
        }
    }
    
    for (const name of Object.keys(nets)) {
        for (const net of nets[name]) {
            if (net.family === 'IPv4' && !net.internal) {
                return net.address;
            }
        }
    }
    
    return 'localhost';
}

// Раздаем статические файлы из папки public
app.use(express.static(path.join(__dirname, 'public')));

// Хранилище активных лобби
const lobbies = {};
// Хранилище таймеров
const turnTimers = {};

// Базовый набор букв
const BASE_LETTERS = ['а', 'а', 'б', 'в', 'г', 'д', 'е', 'з', 'и', 'к', 'л', 'м', 'н', 'о', 'о', 'п', 'р', 'с', 'т', 'у'];

// Цвета игроков
const PLAYER_COLORS = [
    { primary: '#ffb6c1 ', secondary: '#952b3b', name: 'Розовый' },      // 1 игрок
    { primary: '#b0c4de', secondary: '#385275', name: 'Голубой' },      // 2 игрок
    { primary: '#98fb98', secondary: '#276227', name: 'Лимонный' },     // 3 игрок
    { primary: '#e5c795', secondary: '#6a4a12', name: 'Оранжевый' }     // 4 игрок
];

// Генерация короткого кода комнаты
function generateRoomCode() {
    const chars = '0123456789';
    let code = '';
    for (let i = 0; i < 4; i++) {
        code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
}

// Перемешивание массива (алгоритм Фишера-Йетса)
function shuffleArray(array) {
    for (let i = array.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
}

// Создание игрового поля
function createGameBoard(playerCount) {
    const size = playerCount + 3; // (n+3)*(n+3)
    const totalCells = size * size;
    
    // Создаем пул букв: BASE_LETTERS повторяется playerCount раз
    let letterPool = [];
    for (let i = 0; i < playerCount; i++) {
        letterPool = letterPool.concat([...BASE_LETTERS]);
    }
    
    // Перемешиваем пул
    letterPool = shuffleArray(letterPool);
    
    // Берем только нужное количество букв
    const usedLetters = letterPool.slice(0, totalCells);
    
    // Создаем поле
    const board = [];
    for (let i = 0; i < size; i++) {
        const row = [];
        for (let j = 0; j < size; j++) {
            const letterIndex = i * size + j;
            row.push({
                letter: usedLetters[letterIndex] || '?',
                owner: null, // null - ничья, иначе socketId владельца
                row: i,
                col: j
            });
        }
        board.push(row);
    }
    
    return board;
}

// Подсчет очков игроков
function calculateScores(board, players) {
    const scores = {};
    players.forEach(p => scores[p.socketId] = 0);
    
    for (let row of board) {
        for (let cell of row) {
            if (cell.owner && scores.hasOwnProperty(cell.owner)) {
                scores[cell.owner]++;
            }
        }
    }
    
    return scores;
}

// Запуск таймера хода
function startTurnTimer(roomCode) {
    const room = lobbies[roomCode];
    if (!room || !room.gameState) return;
    
    // Останавливаем предыдущий таймер
    stopTurnTimer(roomCode);
    
    // Запускаем новый таймер на 45 секунд
    turnTimers[roomCode] = setTimeout(() => {
        const currentRoom = lobbies[roomCode];
        if (!currentRoom || currentRoom.status !== 'playing') return;
        
        console.log(`⏰ Время вышло в комнате ${roomCode}`);
        
        // Автоматически передаем ход
        const players = currentRoom.gameState.players;
        const currentIndex = players.findIndex(p => p.socketId === currentRoom.gameState.currentTurn);
        const nextIndex = (currentIndex + 1) % players.length;
        currentRoom.gameState.currentTurn = players[nextIndex].socketId;
        currentRoom.gameState.turnStartTime = Date.now();
        
        // Уведомляем всех
        io.to(roomCode).emit('turn-changed', {
            currentTurn: currentRoom.gameState.currentTurn,
            players: currentRoom.gameState.players,
            timeout: true
        });
        
        // Запускаем новый таймер для следующего игрока
        startTurnTimer(roomCode);
        
    }, 45000); // 45 секунд
}

// Остановка таймера
function stopTurnTimer(roomCode) {
    if (turnTimers[roomCode]) {
        clearTimeout(turnTimers[roomCode]);
        delete turnTimers[roomCode];
    }
}

// Проверка завершения игры
function isGameFinished(board) {
    for (let row of board) {
        for (let cell of row) {
            if (cell.owner === null) {
                return false;
            }
        }
    }
    return true;
}

io.on('connection', (socket) => {
    console.log('✅ Новый игрок подключился:', socket.id);

    // Создание новой комнаты
    socket.on('create-room', (playerName) => {
        const roomCode = generateRoomCode();
        
        console.log(`📝 Создание комнаты ${roomCode} для игрока ${playerName} (${socket.id})`);
        
        lobbies[roomCode] = {
            code: roomCode,
            players: [{
                id: socket.id,
                name: playerName,
                ready: false,
                socketId: socket.id,
                color: PLAYER_COLORS[0] // Временно, будет переназначено при старте
            }],
            status: 'waiting',
            createdBy: socket.id,
            gameState: null
        };

        socket.join(roomCode);
        
        socket.emit('room-created', {
            roomCode: roomCode,
            players: lobbies[roomCode].players
        });
    });

    // Подключение к существующей комнате
    socket.on('join-room', ({ roomCode, playerName }) => {
        console.log(`🔍 Попытка подключения к комнате ${roomCode} игроком ${playerName} (${socket.id})`);
        
        const room = lobbies[roomCode];
        
        if (!room) {
            socket.emit('error', 'Комната не найдена');
            return;
        }

        if (room.players.length >= 4) {
            socket.emit('error', 'Комната заполнена');
            return;
        }

        if (room.status === 'playing') {
            socket.emit('error', 'Игра уже началась');
            return;
        }

        const existingPlayer = room.players.find(p => p.socketId === socket.id);
        if (existingPlayer) {
            socket.join(roomCode);
            socket.emit('room-joined', {
                roomCode: roomCode,
                players: room.players
            });
            return;
        }

        const newPlayer = {
            id: socket.id,
            name: playerName,
            ready: false,
            socketId: socket.id,
            color: PLAYER_COLORS[room.players.length]
        };

        room.players.push(newPlayer);
        socket.join(roomCode);

        socket.emit('room-joined', {
            roomCode: roomCode,
            players: room.players
        });

        io.to(roomCode).emit('player-joined', {
            players: room.players
        });
    });

    // Получение состояния комнаты
    socket.on('get-room-state', (roomCode) => {
        const room = lobbies[roomCode];
        if (!room) {
            socket.emit('error', 'Комната не найдена');
            return;
        }

        const playerExists = room.players.some(p => p.socketId === socket.id);
        
        if (!playerExists && room.status === 'waiting') {
            let playerName = `Игрок ${room.players.length + 1}`;
            const newPlayer = {
                id: socket.id,
                name: playerName,
                ready: false,
                socketId: socket.id,
                color: PLAYER_COLORS[room.players.length]
            };
            room.players.push(newPlayer);
            socket.join(roomCode);
            
            io.to(roomCode).emit('player-joined', {
                players: room.players
            });
        }

        socket.emit('room-state', {
            players: room.players,
            status: room.status,
            gameState: room.gameState
        });
    });

    // Игрок готов
    socket.on('player-ready', ({ roomCode }) => {
        const room = lobbies[roomCode];
        if (!room || room.status !== 'waiting') return;

        const player = room.players.find(p => p.socketId === socket.id);
        if (player) {
            player.ready = !player.ready;
            
            io.to(roomCode).emit('player-updated', {
                players: room.players
            });

            checkAllReady(roomCode);
        }
    });

    // Начало игры
    function startGame(roomCode) {
        const room = lobbies[roomCode];
        if (!room) return;

        const playerCount = room.players.length;
        
        // Назначаем цвета игрокам
        room.players.forEach((player, index) => {
            player.color = PLAYER_COLORS[index];
        });

        // Создаем игровое поле
        const board = createGameBoard(playerCount);
        
        // Создаем историю ходов для каждого игрока
        const history = {};
        room.players.forEach(p => {
            history[p.socketId] = [];
        });

        room.gameState = {
            board: board,
            players: room.players.map(p => ({
                socketId: p.socketId,
                name: p.name,
                color: p.color,
                score: 0,
                history: []
            })),
            currentTurn: room.players[0].socketId, // Первый игрок начинает
            status: 'playing',
            selectedLetters: [], // Выбранные буквы для текущего хода
            turnStartTime: Date.now()
        };

        // Подсчитываем начальные очки
        const scores = calculateScores(board, room.players);
        room.gameState.players.forEach(p => {
            p.score = scores[p.socketId] || 0;
        });

        room.status = 'playing';

        io.to(roomCode).emit('game-started', {
            gameState: room.gameState
        });

        // Уведомляем о начале хода
        io.to(roomCode).emit('turn-changed', {
            currentTurn: room.gameState.currentTurn,
            players: room.gameState.players
        });

        // Запускаем таймер
        startTurnTimer(roomCode);
    }

    // Проверка, все ли готовы
    function checkAllReady(roomCode) {
        const room = lobbies[roomCode];
        if (!room || room.players.length < 2) return;

        const allReady = room.players.every(p => p.ready);
        
        if (allReady) {
            startGame(roomCode);
        }
    }

    // Игрок отправляет слово
    socket.on('submit-word', ({ roomCode, word, selectedLetters }) => {
        const room = lobbies[roomCode];
        if (!room || room.status !== 'playing' || !room.gameState) return;

        // Проверяем, что сейчас ход этого игрока
        if (room.gameState.currentTurn !== socket.id) {
            socket.emit('error', 'Сейчас не ваш ход');
            return;
        }

        // Проверяем длину слова
        if (word.length < 2 || word.length > 10) {
            socket.emit('error', 'Слово должно быть от 2 до 10 букв');
            return;
        }

        // Получаем ячейки для обновления
        const board = room.gameState.board;
        const lettersToUpdate = [];
        
        for (let pos of selectedLetters) {
            const cell = board[pos.row][pos.col];
            lettersToUpdate.push(cell);
        }

        const stolenFrom = {}; // Для подсчета украденных букв по игрокам
        
        lettersToUpdate.forEach(cell => {
            // Запоминаем, у кого украли букву
            if (cell.owner && cell.owner !== socket.id) {
                const owner = room.gameState.players.find(p => p.socketId === cell.owner);
                if (owner) {
                    stolenFrom[cell.owner] = {
                        name: owner.name,
                        color: owner.color,
                        count: (stolenFrom[cell.owner]?.count || 0) + 1
                    };
                }
            }
            // Устанавливаем нового владельца
            cell.owner = socket.id;
        });

        // Подсчитываем новые очки
        const scores = calculateScores(board, room.gameState.players);
        
        // Обновляем очки игроков
        room.gameState.players.forEach(p => {
            const oldScore = p.score;
            p.score = scores[p.socketId] || 0;
            
            // Добавляем в историю для текущего игрока
            if (p.socketId === socket.id) {
                const pointsEarned = p.score - oldScore;
                if (pointsEarned > 0) {
                    // Формируем строку с информацией о кражах
                    let stolenInfo = '';
                    Object.values(stolenFrom).forEach(stolen => {
                        if (stolen.count > 0) {
                            stolenInfo += ` <span style="color: ${stolen.color.primary}">-${stolen.count}</span>`;
                        }
                    });
                    
                    p.history.push({
                        word: word,
                        points: pointsEarned,
                        stolen: stolenFrom,
                        displayText: `${word} +${pointsEarned}${stolenInfo}`,
                        timestamp: Date.now()
                    });
                }
            }
        });

        // Проверяем завершение игры
        if (isGameFinished(board)) {
            room.status = 'finished';
            stopTurnTimer(roomCode); // Останавливаем таймер
            io.to(roomCode).emit('game-finished', {
                gameState: room.gameState,
                winner: findWinner(room.gameState.players)
            });
            return;
        }

        // Передаем ход следующему игроку
        const currentPlayerIndex = room.gameState.players.findIndex(p => p.socketId === socket.id);
        const nextPlayerIndex = (currentPlayerIndex + 1) % room.gameState.players.length;
        room.gameState.currentTurn = room.gameState.players[nextPlayerIndex].socketId;
        room.gameState.turnStartTime = Date.now();

        // Отправляем обновленное состояние
        io.to(roomCode).emit('game-updated', {
            gameState: room.gameState,
            lastMove: {
                player: socket.id,
                word: word,
                letters: selectedLetters
            }
        });

        io.to(roomCode).emit('turn-changed', {
            currentTurn: room.gameState.currentTurn,
            players: room.gameState.players
        });

        // Перезапускаем таймер
        startTurnTimer(roomCode); 

    });


    // Игрок выбирает букву
    socket.on('select-letter', ({ roomCode, position }) => {
        const room = lobbies[roomCode];
        if (!room || room.status !== 'playing' || !room.gameState) return;

        // Проверяем, что сейчас ход этого игрока
        if (room.gameState.currentTurn !== socket.id) {
            socket.emit('error', 'Сейчас не ваш ход');
            return;
        }

        const cell = room.gameState.board[position.row][position.col];
        
        // ТЕПЕРЬ РАЗРЕШЕНО выбирать любые буквы, кроме уже выбранных в текущем ходе
        // Проверяем только, не выбрана ли уже эта буква в текущем ходе
        // (эту проверку делаем на клиенте, но можно и здесь)
        
        // Отправляем только этому игроку, что буква выбрана
        socket.emit('letter-selected', {
            position: position,
            letter: cell.letter
        });
    });

    // Игрок отменяет выбор буквы
    socket.on('deselect-letter', ({ roomCode, position }) => {
        const room = lobbies[roomCode];
        if (!room || room.status !== 'playing' || !room.gameState) return;

        if (room.gameState.currentTurn !== socket.id) return;

        socket.emit('letter-deselected', {
            position: position
        });
    });

    // Отключение игрока
    socket.on('disconnect', () => {
        console.log('❌ Игрок отключился:', socket.id);
        
        for (const roomCode in lobbies) {
            const room = lobbies[roomCode];
            const playerIndex = room.players.findIndex(p => p.socketId === socket.id);
            
            if (playerIndex !== -1) {
                const playerName = room.players[playerIndex].name;
                
                stopTurnTimer(roomCode);

                if (room.status === 'playing') {
                    // Если игра идет, помечаем игрока как отключившегося
                    if (room.gameState) {
                        room.gameState.players = room.gameState.players.filter(p => p.socketId !== socket.id);
                    }
                    
                    // Если остался 1 игрок, завершаем игру
                    if (room.gameState.players.length < 2) {
                        room.status = 'finished';
                        io.to(roomCode).emit('game-finished', {
                            gameState: room.gameState,
                            winner: room.gameState.players[0]
                        });
                    } else {
                        // Если отключился игрок, чей был ход, передаем ход следующему
                        if (room.gameState.currentTurn === socket.id) {
                            const nextPlayer = room.gameState.players[0];
                            room.gameState.currentTurn = nextPlayer.socketId;
                            io.to(roomCode).emit('turn-changed', {
                                currentTurn: room.gameState.currentTurn,
                                players: room.gameState.players
                            });
                        }
                        
                        io.to(roomCode).emit('player-left', {
                            players: room.players.filter(p => p.socketId !== socket.id),
                            gameState: room.gameState,
                            leftPlayerId: socket.id
                        });
                    }
                }
                
                room.players.splice(playerIndex, 1);
                
                if (room.players.length === 0) {
                    delete lobbies[roomCode];
                    console.log(`🗑️ Комната ${roomCode} удалена (пуста)`);
                }
                break;
            }
        }
    });

    // Явный выход из комнаты
    socket.on('leave-room', ({ roomCode }) => {
        const room = lobbies[roomCode];
        if (!room) {
            socket.emit('left-room', { success: true });
            return;
        }
    
        stopTurnTimer(roomCode);

        const playerIndex = room.players.findIndex(p => p.socketId === socket.id);
        
        if (playerIndex !== -1) {
            room.players.splice(playerIndex, 1);
            
            if (room.gameState) {
                room.gameState.players = room.gameState.players.filter(p => p.socketId !== socket.id);
            }
            
            socket.leave(roomCode);
            
            if (room.players.length === 0) {
                delete lobbies[roomCode];
            } else {
                io.to(roomCode).emit('player-left', {
                    players: room.players,
                    gameState: room.gameState,
                    leftPlayerId: socket.id
                });
            }
        }
        
        socket.emit('left-room', { success: true });
    });

    // Перезапуск игры
    socket.on('restart-game', ({ roomCode }) => {
        const room = lobbies[roomCode];
        if (!room) return;

        stopTurnTimer(roomCode); // Останавливаем старый таймер


        // Полностью сбрасываем состояние
        const playerCount = room.players.length;
        
        // Назначаем цвета игрокам заново
        room.players.forEach((player, index) => {
            player.ready = false;
            player.color = PLAYER_COLORS[index];
        });
        
        // Создаем новое игровое поле
        const newBoard = createGameBoard(playerCount);
        
        // Создаем новую историю
        const newPlayers = room.players.map(p => ({
            socketId: p.socketId,
            name: p.name,
            color: p.color,
            score: 0,
            history: []
        }));
        
        // Подсчитываем начальные очки
        const scores = calculateScores(newBoard, room.players);
        newPlayers.forEach(p => {
            p.score = scores[p.socketId] || 0;
        });
        
        room.gameState = {
            board: newBoard,
            players: newPlayers,
            currentTurn: room.players[0].socketId,
            status: 'playing',
            selectedLetters: [],
            turnStartTime: Date.now()
        };
        
        room.status = 'playing';
        
        // Отправляем новое состояние игры
        io.to(roomCode).emit('game-started', {
            gameState: room.gameState
        });
        
        io.to(roomCode).emit('turn-changed', {
            currentTurn: room.gameState.currentTurn,
            players: room.gameState.players
        });

        startTurnTimer(roomCode); // Запускаем новый
    });
});

// Поиск победителя
function findWinner(players) {
    let winner = players[0];
    for (let i = 1; i < players.length; i++) {
        if (players[i].score > winner.score) {
            winner = players[i];
        }
    }
    return winner;
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
    console.log('🚀 Сервер запущен на порту', PORT);
    console.log('📱 Доступен в локальной сети по адресу: http://' + getLocalIp() + ':' + PORT);
    console.log('📱 Доступен локально: http://localhost:' + PORT);
});