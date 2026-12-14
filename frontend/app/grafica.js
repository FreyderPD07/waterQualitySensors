const DashboardCharts = (() => {
  const charts = new Map();

  // Tema claro consistente con el resto de la interfaz.
  const COLOR_ejes = "#415b60";
  const COLOR_rejilla = "rgba(21,56,59,.08)";

  function dibujar(canvas, lecturas, variable, configuracion) {
    if (typeof Chart === "undefined" || !canvas) return;

    const etiquetas = lecturas.map((lectura) =>
      new Date(lectura.fecha).toLocaleString("es-CO", {
        timeZone: "America/Bogota", day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit"
      })
    );
    const lineaUmbral = (valor, color) => ({
      data: lecturas.map(() => valor),
      borderColor: color,
      borderDash: [6, 4],
      pointRadius: 0,
      borderWidth: 1.5
    });
    const principal = canvas.id === "grafica_principal";
    const guia = {
      id: "guiaLectura",
      afterDatasetsDraw(chart) {
        if (!principal || !lecturas.length) return;
        const activo = chart.getActiveElements().find(p => p.datasetIndex === 0);
        const indice = activo?.index ?? lecturas.length - 1;
        const punto = chart.getDatasetMeta(0).data[indice];
        if (!punto || punto.skip) return;
        const { x, y } = punto;
        const { ctx, chartArea } = chart;
        const valor = lecturas[indice][variable];
        const tono = tonoEscala(variable, valor, estadoParametro(variable, valor));
        const colores = { verde: "#33936d", ambar: "#d69a23", naranja: "#da702c", rojo: "#c74850" };
        ctx.save();
        ctx.strokeStyle = "#56758e";
        ctx.lineWidth = 1.25;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(chartArea.left, y);
        ctx.lineTo(x, y);
        ctx.lineTo(x, chartArea.bottom);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = colores[tono];
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 6.5, 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    };
    const conjuntos = [{
      label: `${configuracion.nombre} ${configuracion.unidad}`,
      data: lecturas.map((lectura) => lectura[variable]),
      borderColor: "#155e99",
      backgroundColor: "rgba(21,94,153,.1)",
      fill: true,
      tension: .3,
      pointRadius: lecturas.length > 60 ? 0 : 3,
      pointBackgroundColor: "#155e99",
      pointBorderColor: "#ffffff",
      pointBorderWidth: 1.5
    }];

    if (configuracion.max !== undefined) conjuntos.push(lineaUmbral(configuracion.max, "#8394a1"));
    if (configuracion.min !== undefined) conjuntos.push(lineaUmbral(configuracion.min, "#8394a1"));

    charts.get(canvas)?.destroy();
    charts.set(canvas, new Chart(canvas, {
      type: "line",
      data: { labels: etiquetas, datasets: conjuntos },
      plugins: [guia],
      options: {
        responsive: true,
        layout: { padding: { right: principal ? 12 : 0 } },
        interaction: { mode: "index", axis: "x", intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: { filter: item => item.datasetIndex === 0,
            callbacks: { label: item => configuracion.nombre + " " + item.parsed.y.toFixed(configuracion.decimales) + " " + configuracion.unidad } }
        },
        scales: {
          x: {
            offset: principal,
            ticks: { maxTicksLimit: 8, color: COLOR_ejes },
            grid: { color: COLOR_rejilla }
          },
          y: {
            grace: principal ? "12%" : 0,
            ticks: { color: COLOR_ejes },
            grid: { color: COLOR_rejilla }
          }
        }
      }
    }));
  }

  return Object.freeze({ dibujar });
})();
