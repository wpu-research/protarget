import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { RuntimeConfig } from '../../common/runtime-config';
import { AuthController, MeController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthGuard } from './auth.guard';
import { AuthRateLimitService } from './auth-rate-limit.service';
import { SessionService } from './session.service';
import { SessionCleanup } from './session-cleanup';

@Global()
@Module({
  controllers: [AuthController, MeController],
  providers: [RuntimeConfig, AuthService, SessionService, AuthRateLimitService, SessionCleanup,
    { provide: APP_GUARD, useClass: AuthGuard }],
  exports: [RuntimeConfig, SessionService, AuthRateLimitService],
})
export class AuthModule {}
