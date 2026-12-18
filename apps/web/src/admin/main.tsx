import "../zod-config";
import { Toaster, TooltipProvider } from "@rakazo/ui-web";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { I18nBootstrap } from "../components/I18nBootstrap";
import { applyUiAppearance } from "../lib/preferences/ui-appearance";
import { queryClient } from "../lib/query/query";
import { AdminApp } from "./AdminApp";
import "../styles.css";

applyUiAppearance();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <I18nBootstrap>
      <BrowserRouter>
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>
            <AdminApp />
          </TooltipProvider>
          <Toaster />
        </QueryClientProvider>
      </BrowserRouter>
    </I18nBootstrap>
  </StrictMode>,
);
