const API_URL = "https://www.dhlottery.co.kr/lt645/selectPstLt645InfoNew.do";
const CACHE_KEY = "pj-lotto.draw-cache.v2";
const FIRST_DRAW_DATE_UTC = Date.UTC(2002, 11, 7);

const ballClass = (number) => {
  if (number <= 10) return "ball-yellow";
  if (number <= 20) return "ball-blue";
  if (number <= 30) return "ball-red";
  if (number <= 40) return "ball-gray";
  return "ball-green";
};

const formatNumber = (number) => String(number).padStart(2, "0");

const createBall = (number, small = false) => {
  const span = document.createElement("span");
  span.className = `ball ${ballClass(number)}${small ? " small" : ""}`;
  span.textContent = formatNumber(number);
  span.setAttribute("aria-label", `${number}번`);
  return span;
};

const renderBalls = (target, numbers, small = false) => {
  target.replaceChildren(...numbers.map((number) => createBall(number, small)));
};

const setStatus = (message) => {
  document.querySelector("#generated-at").textContent = message;
};

const getSeoulParts = (now = new Date()) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));

  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
  };
};

const expectedLatestRound = (now = new Date()) => {
  const seoul = getSeoulParts(now);
  const dayMs = 24 * 60 * 60 * 1000;
  const todayUtc = Date.UTC(seoul.year, seoul.month - 1, seoul.day);
  let round = Math.floor((todayUtc - FIRST_DRAW_DATE_UTC) / (7 * dayMs)) + 1;
  const weekday = new Date(todayUtc).getUTCDay();

  if (weekday === 6 && seoul.hour < 21) {
    round -= 1;
  }

  return Math.max(1, round);
};

const formatApiDate = (yyyymmdd) => {
  const value = String(yyyymmdd || "");
  if (value.length !== 8) return "";
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
};

const normalizeDraw = (item) => ({
  round: Number(item.ltEpsd),
  numbers: [1, 2, 3, 4, 5, 6].map((index) => Number(item[`tm${index}WnNo`])),
  bonus: Number(item.bnsWnNo),
  date: formatApiDate(item.ltRflYmd),
});

const apiUrl = (params) => {
  const url = new URL(API_URL);
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
  return url;
};

const fetchDrawWindow = async (params) => {
  const response = await fetch(apiUrl(params), {
    method: "GET",
    mode: "cors",
    cache: "no-store",
    credentials: "omit",
    headers: {
      Accept: "application/json,text/plain,*/*",
    },
  });

  if (!response.ok) {
    throw new Error(`동행복권 API 응답 오류 (${response.status})`);
  }

  const payload = await response.json();
  return (payload.data?.list || []).map(normalizeDraw);
};

const readCache = () => {
  try {
    const parsed = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (!parsed || !Array.isArray(parsed.draws)) return [];
    return parsed.draws;
  } catch {
    return [];
  }
};

const writeCache = (draws) => {
  try {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({
        savedAt: new Date().toISOString(),
        draws,
      }),
    );
  } catch {
    // Local storage is an optimization only. Ignore quota/private-mode failures.
  }
};

const mergeDraws = (...groups) => {
  const map = new Map();
  groups.flat().forEach((draw) => {
    if (draw.round && draw.numbers.length === 6) {
      map.set(draw.round, draw);
    }
  });
  return [...map.values()].sort((a, b) => a.round - b.round);
};

const findLatestWindow = async () => {
  let target = expectedLatestRound();

  for (let attempts = 0; attempts < 12 && target >= 1; attempts += 1) {
    const draws = await fetchDrawWindow({
      srchDir: "center",
      srchLtEpsd: String(target),
    });

    if (draws.length > 0) {
      return draws;
    }

    target -= 1;
  }

  throw new Error("동행복권 API에서 최신 회차 데이터를 찾지 못했습니다.");
};

const loadDrawsFromApi = async () => {
  const cached = readCache();
  const latestWindow = await findLatestWindow();
  let draws = mergeDraws(cached, latestWindow);
  const latestRound = Math.max(...latestWindow.map((draw) => draw.round));
  const cachedRounds = new Set(cached.map((draw) => draw.round));
  const cachedHasFullHistory = cached.some((draw) => draw.round === 1);
  const cachedHasLatestWindow = latestWindow.every((draw) => cachedRounds.has(draw.round));

  if (cachedHasFullHistory && cachedHasLatestWindow && draws.at(-1)?.round >= latestRound) {
    return draws;
  }

  let cursor = Math.min(...draws.map((draw) => draw.round));

  while (cursor > 1) {
    setStatus(`동행복권 데이터 수집 중... ${draws.length}개 회차`);
    const older = await fetchDrawWindow({
      srchDir: "older",
      srchCursorLtEpsd: String(cursor),
    });

    if (older.length === 0) break;

    const nextCursor = Math.min(...older.map((draw) => draw.round));
    draws = mergeDraws(draws, older);

    if (nextCursor >= cursor) break;
    cursor = nextCursor;
  }

  writeCache(draws);
  return draws;
};

const createSeededRandom = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
};

const weightedSampleWithoutReplacement = (candidates, weights, count, random) => {
  const pool = candidates.map((number, index) => ({
    number,
    weight: Math.max(weights[index], 0),
  }));
  const selected = [];

  while (pool.length > 0 && selected.length < count) {
    const total = pool.reduce((sum, item) => sum + item.weight, 0);
    let index = pool.length - 1;

    if (total <= 0) {
      index = Math.floor(random() * pool.length);
    } else {
      const threshold = random() * total;
      let running = 0;
      for (let i = 0; i < pool.length; i += 1) {
        running += pool[i].weight;
        if (running >= threshold) {
          index = i;
          break;
        }
      }
    }

    selected.push(pool.splice(index, 1)[0].number);
  }

  return selected.sort((a, b) => a - b);
};

const countNumbers = (draws) => {
  const counts = new Map();
  draws.forEach((draw) => {
    draw.numbers.forEach((number) => {
      counts.set(number, (counts.get(number) || 0) + 1);
    });
  });
  return counts;
};

const monteCarloRecommendations = (draws, random, n = 5) => {
  const counts = countNumbers(draws);
  const total = draws.length * 6;
  const candidates = Array.from({ length: 45 }, (_, index) => index + 1);
  const recent = draws.slice(-30).reverse();
  const weights = candidates.map((number) => {
    const frequency = (counts.get(number) || 0) / total;
    const recencyBonus = recent.reduce((sum, draw, index) => {
      return draw.numbers.includes(number) ? sum + 1 / Math.sqrt(index + 3) : sum;
    }, 0);
    return frequency + recencyBonus * 0.015 + 0.001;
  });

  return Array.from({ length: n }, () =>
    weightedSampleWithoutReplacement(candidates, weights, 6, random),
  );
};

const markovRecommendations = (draws, random, n = 5) => {
  const transitions = new Map();
  const counts = countNumbers(draws);
  const candidates = Array.from({ length: 45 }, (_, index) => index + 1);

  for (let i = 0; i < draws.length - 1; i += 1) {
    draws[i].numbers.forEach((previousNumber) => {
      if (!transitions.has(previousNumber)) transitions.set(previousNumber, new Map());
      const nextMap = transitions.get(previousNumber);
      draws[i + 1].numbers.forEach((nextNumber) => {
        nextMap.set(nextNumber, (nextMap.get(nextNumber) || 0) + 1);
      });
    });
  }

  const latest = draws.at(-1);
  const scores = new Map();
  latest.numbers.forEach((number) => {
    const nextMap = transitions.get(number) || new Map();
    nextMap.forEach((score, nextNumber) => {
      scores.set(nextNumber, (scores.get(nextNumber) || 0) + score);
    });
  });

  const weights = candidates.map((number) => {
    return (scores.get(number) || 0) + (counts.get(number) || 0) * 0.08 + 0.001;
  });

  return Array.from({ length: n }, () =>
    weightedSampleWithoutReplacement(candidates, weights, 6, random),
  );
};

const topPicksFromMethods = (methods, count = 5) => {
  const counts = new Map();

  methods.forEach((method) => {
    method.combinations.flat().forEach((number) => {
      counts.set(number, (counts.get(number) || 0) + 1);
    });
  });

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, count)
    .map(([number]) => number)
    .sort((a, b) => a - b);
};

const sampleUnique = (numbers, count, random) => {
  const pool = [...new Set(numbers)];
  const selected = [];

  while (pool.length > 0 && selected.length < count) {
    const index = Math.floor(random() * pool.length);
    selected.push(pool.splice(index, 1)[0]);
  }

  return selected;
};

const recentSixMonthRecommendations = (draws, random, n = 5) => {
  const recentDraws = draws.slice(-26);
  const latestNumbers = draws.at(-1).numbers;
  const counts = countNumbers(recentDraws);
  let frequentNumbers = [...counts.entries()]
    .filter(([, count]) => count === 3 || count === 4)
    .map(([number]) => number);

  if (frequentNumbers.length < 5) {
    frequentNumbers = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([number]) => number);
  }

  return Array.from({ length: n }, () => {
    const includedNumber = latestNumbers[Math.floor(random() * latestNumbers.length)];
    const candidates = frequentNumbers.filter((number) => number !== includedNumber);
    const remaining = sampleUnique(candidates, 5, random);

    if (remaining.length < 5) {
      const fallback = sampleUnique(
        Array.from({ length: 45 }, (_, index) => index + 1).filter(
          (number) => number !== includedNumber && !remaining.includes(number),
        ),
        5 - remaining.length,
        random,
      );
      remaining.push(...fallback);
    }

    return [includedNumber, ...remaining].sort((a, b) => a - b);
  });
};

const buildPredictionPayload = (draws) => {
  if (draws.length < 10) {
    throw new Error("예측을 계산하려면 최소 10회차 이상의 당첨 이력이 필요합니다.");
  }

  const latest = draws.at(-1);
  const expected = expectedLatestRound();
  const seed = Number(`${new Date().toISOString().slice(0, 10).replaceAll("-", "")}${latest.round}`);
  const random = createSeededRandom(seed);
  const counts = countNumbers(draws);
  const hotNumbers = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([number]) => number);
  const methods = [
    {
      id: "monte-carlo",
      name: "몬테카를로 빈도 가중",
      description: "브라우저에서 수집한 과거 출현 빈도와 최근 30회차 가중치를 섞어 샘플링합니다.",
      combinations: monteCarloRecommendations(draws, random),
    },
    {
      id: "markov-chain",
      name: "마르코프 전이 분석",
      description: "직전 회차 번호 뒤에 다음 회차에서 함께 나타난 번호 전이 빈도를 점수화합니다.",
      combinations: markovRecommendations(draws, random),
    },
    {
      id: "recent-six-month",
      name: "최근 6개월 패턴",
      description: "최근 26회차에서 3~4회 나온 번호와 최신 회차 번호 1개를 섞어 조합합니다.",
      combinations: recentSixMonthRecommendations(draws, random),
    },
  ];

  return {
    generatedAt: new Date().toLocaleString("ko-KR"),
    source: "동행복권 브라우저 직접 API",
    latestRound: latest.round,
    expectedLatestRound: expected,
    isUpToDate: latest.round >= expected,
    latestNumbers: latest.numbers,
    latestBonus: latest.bonus,
    drawCount: draws.length,
    hotNumbers,
    topPicks: topPicksFromMethods(methods),
    recentDraws: draws.slice(-8).reverse(),
    methods,
  };
};

const renderMethods = (methods) => {
  const container = document.querySelector("#methods");
  const cards = methods.map((method) => {
    const card = document.createElement("article");
    card.className = "method-card";

    const title = document.createElement("h2");
    title.textContent = method.name;

    const description = document.createElement("p");
    description.textContent = method.description;

    const combos = document.createElement("div");
    combos.className = "combos";

    method.combinations.forEach((numbers, index) => {
      const row = document.createElement("div");
      row.className = "combo";

      const label = document.createElement("span");
      label.className = "combo-index";
      label.textContent = `추천 ${index + 1}`;

      const ballRow = document.createElement("div");
      ballRow.className = "ball-row";
      renderBalls(ballRow, numbers);

      row.append(label, ballRow);
      combos.append(row);
    });

    card.append(title, description, combos);
    return card;
  });

  container.replaceChildren(...cards);
};

const renderRecentDraws = (draws) => {
  const container = document.querySelector("#recent-draws");
  const items = draws.map((draw) => {
    const item = document.createElement("div");
    item.className = "history-item";

    const round = document.createElement("span");
    round.className = "round-label";
    round.textContent = `${draw.round}회`;

    const numbers = document.createElement("div");
    numbers.className = "draw-numbers";
    renderBalls(numbers, [...draw.numbers, draw.bonus], true);

    item.append(round, numbers);
    return item;
  });

  container.replaceChildren(...items);
};

const renderApp = (data) => {
  document.querySelector("#latest-round").textContent = `${data.latestRound}회`;
  document.querySelector("#draw-count").textContent = `${data.drawCount}개`;
  document.querySelector("#generated-at").textContent = `계산 시각 ${data.generatedAt}`;

  const freshness = document.querySelector("#freshness");
  freshness.classList.toggle("stale", !data.isUpToDate);
  freshness.textContent = data.isUpToDate
    ? "브라우저에서 최신 예상 회차까지 반영됨"
    : `예상 최신 ${data.expectedLatestRound}회, 현재 ${data.latestRound}회까지 반영`;

  renderBalls(document.querySelector("#latest-numbers"), data.latestNumbers);
  renderBalls(document.querySelector("#top-picks"), data.topPicks);
  renderBalls(document.querySelector("#hot-numbers"), data.hotNumbers, true);
  renderMethods(data.methods);
  renderRecentDraws(data.recentDraws);
};

const renderError = (message) => {
  const methods = document.querySelector("#methods");
  const error = document.createElement("div");
  error.className = "error";
  error.textContent = message;
  methods.replaceChildren(error);
};

setStatus("동행복권 API 연결 중...");

loadDrawsFromApi()
  .then((draws) => {
    setStatus("브라우저에서 추천 번호 계산 중...");
    return buildPredictionPayload(draws);
  })
  .then(renderApp)
  .catch((error) => {
    renderError(error.message);
    setStatus("데이터 생성 실패");
  });
