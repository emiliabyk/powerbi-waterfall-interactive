import * as d3 from "d3";
import powerbiVisualsApi from "powerbi-visuals-api";

import ISelectionManager = powerbiVisualsApi.extensibility.ISelectionManager;
import IVisual = powerbiVisualsApi.extensibility.visual.IVisual;
import VisualUpdateOptions = powerbiVisualsApi.extensibility.visual.VisualUpdateOptions;
import IVisualHost = powerbiVisualsApi.extensibility.visual.IVisualHost;
import ISelectionId = powerbi.extensibility.ISelectionId;

interface DataPoint {
    category: string;
    subcategory: string;
    value: number;
    start: number;
    end: number;
    selectionId: ISelectionId;
}

export class Visual implements IVisual {
    private svg: d3.Selection<SVGSVGElement, unknown, HTMLElement, any>;
    private host: IVisualHost;
    private selectionManager: ISelectionManager;

    constructor(options: powerbiVisualsApi.extensibility.visual.VisualConstructorOptions) {
        this.svg = d3.select(options.element)
            .append("svg")
            .classed("waterfall", true);

        this.host = options.host;
        this.selectionManager = this.host.createSelectionManager();
    }

    public update(options: VisualUpdateOptions): void {
        const width = options.viewport.width;
        const height = options.viewport.height;

        this.svg.attr("width", width).attr("height", height);
        this.svg.selectAll("*").remove();

        const categorical = options.dataViews?.[0]?.categorical;
        if (!categorical || !categorical.categories || !categorical.values) return;

        /* =======================
           1️⃣ Data Power BI
        ======================= */
        const categoryField = categorical.categories[0];
        const categoryValues = categoryField.values;
        const valueGroups = categorical.values.grouped();

        const data: DataPoint[] = [];

        valueGroups.forEach(group => {
            const subcategory = String(group.name);
            const values = group.values[0].values;

            values.forEach((v, i) => {
                data.push({
                    category: String(categoryValues[i]),
                    subcategory,
                    value: Number(v) || 0,
                    start: 0,
                    end: 0,
                    selectionId: this.host
                        .createSelectionIdBuilder()
                        .withCategory(categoryField, i)      // Category
                        .withSeries(categorical.values, group) // Subcategory
                        .createSelectionId()
                });
            });
        });

        if (!data.length) return;

        /* =======================
           2️⃣ Tri catégories
        ======================= */
        const sortedCategories = Array.from(
            new Set(data.map(d => d.category))
        ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

        /* =======================
           3️⃣ Waterfall + stack
        ======================= */
        const grouped = d3.group(data, d => d.category);
        const stackedData: DataPoint[] = [];
        const categorySums: Record<string, number> = {};

        let cumulative = 0;

        for (const cat of sortedCategories) {
            const subData = grouped.get(cat) || [];
            let start = cumulative;
            let sum = 0;

            for (const d of subData) {
                const end = start + d.value;
                stackedData.push({ ...d, start, end });
                start = end;
                sum += d.value;
            }

            categorySums[cat] = sum;
            cumulative += sum;
        }

        /* =======================
           4️⃣ TOTAL
        ======================= */
        const totalBySub = d3.rollup(
            data,
            v => d3.sum(v, d => d.value),
            d => d.subcategory
        );

        let totalStart = 0;
        let totalSum = 0;

        for (const [sub, val] of totalBySub) {
            const end = totalStart + (val as number);
            totalSum += val as number;

            stackedData.push({
                category: "Total",
                subcategory: sub,
                value: val as number,
                start: totalStart,
                end,
                selectionId: this.host.createSelectionIdBuilder().createSelectionId()
            });

            totalStart = end;
        }

        /* =======================
           5️⃣ Scales
        ======================= */
        const xScale = d3.scaleBand<string>()
            .domain([...sortedCategories, "Total"])
            .range([80, width - 20])
            .padding(0.4);

        const yScale = d3.scaleLinear()
            .domain([0, d3.max(stackedData, d => d.end)! * 1.1])
            .range([height - 40, 20]);

        /* =======================
           6️⃣ Format & couleurs
        ======================= */
        const numberFormat = d3.format(",");
        const formatMillions = (v: number) =>
            `€${numberFormat(Math.round(v / 1_000_000))}M`; 
        const formatExact = (v: number) =>
            `€${numberFormat(Math.round(v))}`;

        const colorMap: Record<string, string> = {
            "Current Investor": "#1E314D",
            "Prospective Investor": "#EA5537"
        };
        const color = (s: string) => colorMap[s] || "#AB265C";

        const categoryName = categoryField.source.displayName;
        const valueName = valueGroups[0].values[0].source.displayName;

        /* =======================
           7️⃣ Dessin barres
        ======================= */
        const groups = this.svg
            .selectAll<SVGGElement, [string, DataPoint[]]>("g.group")
            .data(Array.from(d3.group(stackedData, d => d.category)))
            .enter()
            .append("g")
            .attr("class", "group")
            .attr("transform", d => `translate(${xScale(d[0])},0)`);

        const self = this;

        groups.each(function ([cat, values]) {
            const g = d3.select(this);

            g.selectAll<SVGRectElement, DataPoint>("rect")
                .data(values)
                .enter()
                .append("rect")
                .attr("x", 0)
                .attr("width", xScale.bandwidth())
                .attr("y", d => yScale(d.end))
                .attr("height", d => yScale(d.start) - yScale(d.end))
                .attr("fill", d => color(d.subcategory))
                .style("cursor", "pointer")
                .on("click", function (event, d) {
                    event.stopPropagation();
                    const multi = event.ctrlKey || event.metaKey;

                    self.selectionManager.select(d.selectionId, multi).then(ids => {
                        self.svg.selectAll<SVGRectElement, DataPoint>("rect")
                            .attr("opacity", v =>
                                ids.some(id => (id as any).equals(v.selectionId)) ? 1 : 0.3
                            );
                    });
                })
                .append("title")
                .text(d => `${categoryName}: ${d.category}\nSubcategory: ${d.subcategory}\n${valueName}: ${formatExact(d.value)}`);

            g.selectAll<SVGTextElement, DataPoint>("text.segment-label")
                .data(values)
                .enter()
                .append("text")
                .attr("x", xScale.bandwidth() / 2)
                .attr("y", d => (yScale(d.start) + yScale(d.end)) / 2)
                .attr("text-anchor", "middle")
                .attr("dominant-baseline", "middle")
                .style("font-size", "10px")
                .style("fill", "white")
                .style("pointer-events", "none")
                .text(d => formatMillions(d.value))
                .style("display", d =>
                    (yScale(d.start) - yScale(d.end)) > 14 ? "block" : "none"
                );

            const topValue = cat === "Total" ? totalSum : categorySums[cat];
            g.append("text")
                .attr("x", xScale.bandwidth() / 2)
                .attr("y", yScale(d3.max(values, d => d.end)!))
                .attr("dy", -6)
                .attr("text-anchor", "middle")
                .style("font-size", "12px")
                .style("font-weight", "bold")
                .text(formatMillions(topValue));
        });

        /* =======================
           7.5️⃣ Légende subcategory avec cercles
        ====================== */
        const subcategories = Array.from(new Set(data.map(d => d.subcategory)));
        const legendX = 0; 
        const legendSpacing = 120; 
        const circleRadius = 6;
        const maxYValue = d3.max(stackedData, d => d.end)!;
        const legendY = yScale(maxYValue) - 37.8;

        const legend = this.svg.append("g").attr("class", "legend");

        subcategories.forEach((sub, i) => {
            const gLegend = legend.append("g")
                .attr("transform", `translate(${legendX + i * legendSpacing}, ${legendY})`);

            gLegend.append("circle")
                .attr("r", circleRadius)
                .attr("cx", circleRadius)
                .attr("cy", circleRadius)
                .attr("fill", color(sub));

            gLegend.append("text")
                .attr("x", circleRadius * 2 + 5)
                .attr("y", circleRadius)
                .attr("dominant-baseline", "middle")
                .style("font-size", "12px")
                .text(sub);
        });

        /* =======================
           8️⃣ Connecteurs waterfall
        ======================= */
        const categoriesWithTotal = [...sortedCategories, "Total"];

        for (let i = 0; i < categoriesWithTotal.length - 1; i++) {
            const current = categoriesWithTotal[i];
            const next = categoriesWithTotal[i + 1];

            const currentData = stackedData.filter(d => d.category === current);
            const nextData = stackedData.filter(d => d.category === next);

            let y1: number;
            let y2: number;

            if (next === "Total") {
                y1 = d3.max(currentData, d => d.end)!;
                y2 = d3.max(nextData, d => d.end)!;
            } else {
                y1 = d3.max(currentData, d => d.end)!;
                y2 = d3.min(nextData, d => d.start)!;
            }

            this.svg.append("line")
                .attr("x1", xScale(current)! + xScale.bandwidth())
                .attr("y1", yScale(y1))
                .attr("x2", xScale(next)!)
                .attr("y2", yScale(y2))
                .attr("stroke", "#555")
                .attr("stroke-width", 1);
        }

        /* =======================
           9️⃣ Axes
        ======================= */
        this.svg.append("g")
            .attr("transform", `translate(0,${height - 40})`)
            .call(d3.axisBottom(xScale));

        this.svg.append("g")
            .attr("transform", "translate(80,0)")
            .call(
                d3.axisLeft(yScale)
                    .ticks(5)
                    .tickFormat(d => formatMillions(+d))
            );

        /* =======================
           🔟 Clear sélection
        ======================= */
        this.svg.on("click", () => {
            this.selectionManager.clear();
            this.svg.selectAll<SVGRectElement, DataPoint>("rect")
                .attr("opacity", 1);
        });
    }
}
