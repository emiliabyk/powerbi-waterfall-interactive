import powerbiVisualsApi from "powerbi-visuals-api";
import IVisual = powerbiVisualsApi.extensibility.visual.IVisual;
import VisualUpdateOptions = powerbiVisualsApi.extensibility.visual.VisualUpdateOptions;
export declare class Visual implements IVisual {
    private svg;
    private host;
    private selectionManager;
    constructor(options: powerbiVisualsApi.extensibility.visual.VisualConstructorOptions);
    update(options: VisualUpdateOptions): void;
}
