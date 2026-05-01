const DATA_URL = "./data/lotto-predictions.json";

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
  document.querySelector("#generated-at").textContent = `생성 시각 ${data.generatedAt}`;

  const freshness = document.querySelector("#freshness");
  freshness.classList.toggle("stale", !data.isUpToDate);
  freshness.textContent = data.isUpToDate
    ? "최신 예상 회차까지 반영됨"
    : `예상 최신 ${data.expectedLatestRound}회, 현재 ${data.latestRound}회까지 반영`;

  renderBalls(document.querySelector("#latest-numbers"), data.latestNumbers);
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

fetch(DATA_URL, { cache: "no-store" })
  .then((response) => {
    if (!response.ok) {
      throw new Error(`데이터 파일을 읽을 수 없습니다. (${response.status})`);
    }
    return response.json();
  })
  .then(renderApp)
  .catch((error) => {
    renderError(error.message);
  });
