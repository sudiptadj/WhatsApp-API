import { Module } from '@nestjs/common';
import { AccountPolicyController, UsersController } from './users.controller';

@Module({
  controllers: [UsersController, AccountPolicyController],
})
export class UsersModule {}
