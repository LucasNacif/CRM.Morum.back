import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller.js';
import { AuthModule } from './auth/auth.module.js';
import { JwtAuthGuard } from './auth/jwt-auth.guard.js';
import { BusinessGuard } from './common/business.js';
import { HideCostsInterceptor } from './common/hide-costs.interceptor.js';
import { CategoriesController } from './categories/categories.controller.js';
import { ColorsController } from './colors/colors.controller.js';
import { LabelsController, LabelsService } from './labels/labels.controller.js';
import { MembersController, MembersService } from './members/members.controller.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ProductsController, VariantsController } from './products/products.controller.js';
import { ProductImagesController, ProductImagesService } from './products/images.js';
import { ProductsService } from './products/products.service.js';
import { StorageService } from './storage/storage.service.js';
import { PurchasesController, PurchasesService } from './purchases/purchases.controller.js';
import { ReportsController, ReportsService } from './reports/reports.controller.js';
import { SettingsController } from './settings/settings.controller.js';
import { SalesController, SalesService } from './sales/sales.controller.js';
import { StockModule } from './stock/stock.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),
    PrismaModule,
    AuthModule,
    StockModule,
  ],
  controllers: [
    AppController,
    CategoriesController,
    ColorsController,
    ProductsController,
    VariantsController,
    ProductImagesController,
    PurchasesController,
    SalesController,
    LabelsController,
    ReportsController,
    SettingsController,
    MembersController,
  ],
  providers: [
    // Los guards corren en este orden: límite de pedidos, sesión y, con el usuario ya identificado,
    // su acceso al negocio activo.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: BusinessGuard },
    { provide: APP_INTERCEPTOR, useClass: HideCostsInterceptor },
    MembersService,
    ProductsService,
    ProductImagesService,
    StorageService,
    PurchasesService,
    SalesService,
    LabelsService,
    ReportsService,
  ],
})
export class AppModule {}
