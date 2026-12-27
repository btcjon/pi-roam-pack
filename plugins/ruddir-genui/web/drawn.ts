// Every component by its catalog name. Apart from `ui.tsx`, which gets it with the surface: the components draw their
// children through `ui.tsx`, so it can't import them.

import type { ComponentType } from "react";
import { INPUTS } from "./inputs.tsx";
import { PARTS } from "./parts.tsx";
import { DataTable } from "./table.tsx";
import type { DrawnProps } from "./ui.tsx";

export const DRAWN: Readonly<Record<string, ComponentType<DrawnProps>>> = { ...PARTS, ...INPUTS, Table: DataTable };
