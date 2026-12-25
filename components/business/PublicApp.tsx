"use client";

import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";

import { Spinner } from "@/amicable-embedded/src/components/ui";
import { RouterBridge } from "./RouterBridge";

const Storefront = lazy(() => import("@/amicable-embedded/src/pages/public/StorefrontPage"));
const Order = lazy(() => import("@/amicable-embedded/src/pages/OrderPage"));
const OrderStatus = lazy(() => import("@/amicable-embedded/src/pages/OrderStatusPage"));
const Phone = lazy(() => import("@/amicable-embedded/src/pages/PhonePage"));

/** What a business's own customers use: chat, ordering, order tracking and the call simulator. */
export default function PublicApp() {
  return (
    <RouterBridge>
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route path="/ask/:slug" element={<Storefront />} />
          <Route path="/order/:slug" element={<Order />} />
          <Route path="/order/:slug/:id" element={<OrderStatus />} />
          <Route path="/call/:slug" element={<Phone />} />
        </Routes>
      </Suspense>
    </RouterBridge>
  );
}
