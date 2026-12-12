import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { PrismaModule } from './prisma/prisma.module';
import { EventsModule } from './common/events/events.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { AccessPolicyGuard } from './common/guards/access-policy.guard';
import { AuditModule } from './modules/audit/audit.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { SessionsModule } from './modules/sessions/sessions.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { GroupsModule } from './modules/groups/groups.module';
import { RoutingModule } from './modules/routing/routing.module';
import { WhatsAppModule } from './modules/whatsapp/whatsapp.module';
import { InboxModule } from './modules/inbox/inbox.module';
import { ContactsModule } from './modules/contacts/contacts.module';
import { PipelinesModule } from './modules/pipelines/pipelines.module';
import { BroadcastsModule } from './modules/broadcasts/broadcasts.module';
import { AutomationsModule } from './modules/automations/automations.module';
import { FlowsModule } from './modules/flows/flows.module';
import { AiModule } from './modules/ai/ai.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { PublicApiModule } from './modules/public-api/public-api.module';
import { MediaModule } from './modules/media/media.module';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    PrismaModule,
    EventsModule,
    AuditModule,
    RealtimeModule,
    SessionsModule,
    AuthModule,
    UsersModule,
    GroupsModule,
    RoutingModule,
    MediaModule,
    WhatsAppModule,
    InboxModule,
    ContactsModule,
    PipelinesModule,
    BroadcastsModule,
    AutomationsModule,
    FlowsModule,
    AiModule,
    DashboardModule,
    PublicApiModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: AccessPolicyGuard },
  ],
})
export class AppModule {}
