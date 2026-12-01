<?php

namespace cfiles\functional;

use cfiles\FunctionalTester;
use humhub\helpers\Html;
use humhub\modules\cfiles\models\Folder;
use humhub\modules\space\models\Space;
use PHPUnit\Framework\Assert;
use RuntimeException;
use Yii;

class MoveToAnotherSpaceCest
{
    public function testButtonIsShownForSingleItem(FunctionalTester $I)
    {
        $folders = $this->createFolders($I, ['Folder A']);
        $content = $folders[0]->content;

        $I->amOnSpace2('/cfiles/move', [], ['selection' => [$folders[0]->getItemId()]]);
        $I->seeResponseCodeIs(200);
        $source = $I->grabPageSource();
        Assert::assertStringContainsString('Move to another Space', $source);
        Assert::assertStringContainsString('data-action-click="ui.modal.load"', $source);
        Assert::assertStringContainsString(Html::encode($content->container->createUrl('/content/move/move', ['id' => $content->id])), $source);
    }

    public function testButtonIsHiddenForMultipleItems(FunctionalTester $I)
    {
        $folders = $this->createFolders($I, ['Folder A', 'Folder B']);

        $I->amOnSpace2('/cfiles/move', [], ['selection' => [$folders[0]->getItemId(), $folders[1]->getItemId()]]);
        $I->seeResponseCodeIs(200);
        $source = $I->grabPageSource();
        Assert::assertStringContainsString('input-hidden-selectedFolder', $source);
        Assert::assertStringNotContainsString('Move to another Space', $source);
    }

    /**
     * @param string[] $titles
     * @return Folder[]
     */
    private function createFolders(FunctionalTester $I, array $titles): array
    {
        $I->enableModule(2, 'cfiles');
        Yii::$app->installationState->setInstalled();
        $I->switchIdentity('User1');

        $root = Folder::getOrInitRoot(Space::findOne(2));

        $folders = [];
        foreach ($titles as $title) {
            $folder = $root->newFolder($title);
            if (!$folder->save()) {
                throw new RuntimeException('Folder "' . $title . '" could not be saved');
            }
            $folders[] = $folder;
        }

        return $folders;
    }
}
