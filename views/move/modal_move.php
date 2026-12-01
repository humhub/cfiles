<?php

use humhub\components\View;
use humhub\helpers\Html;
use humhub\modules\cfiles\models\forms\MoveForm;
use humhub\widgets\modal\Modal;
use humhub\widgets\modal\ModalButton;

/* @var $this View */
/* @var $model MoveForm */

$footer = ModalButton::cancel();
if ($moveToContainerUrl = $model->getMoveToContainerUrl()) {
    $footer .= ' ' . ModalButton::info(Yii::t('CfilesModule.base', 'Move to another Space'))->load($moveToContainerUrl);
}
$footer .= ' ' . ModalButton::save()->submit($model->getMoveUrl());
?>

<?php $form = Modal::beginFormDialog([
    'title' => Yii::t('CfilesModule.base', '<strong>Move</strong> files'),
    'footer' => $footer,
]) ?>

    <?= $this->render('directory_tree', ['root' => $model->root]) ?>

    <?= $form->field($model, 'destId')->hiddenInput(['id' => 'input-hidden-selectedFolder'])->label(false) ?>

    <?php foreach ($model->selection as $item) : ?>
        <?= Html::hiddenInput('selection[]', $item, ['class' => 'input-hidden-selectedItem']) ?>
    <?php endforeach; ?>

<?php Modal::endFormDialog()?>
