"use client";

/**
 * Wrapper client da página /veiculos (a page.tsx é RSC).
 */

import { VeiculosTable } from "./VeiculosTable";

export function VeiculosClient() {
  return (
    <div className="space-y-6">
      <VeiculosTable />
    </div>
  );
}
